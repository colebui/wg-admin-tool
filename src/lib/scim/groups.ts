import { one, query, type Queryable } from '../db';
import { config } from '../config';
import { ScimError, isUuid, notFound } from './errors';
import { filterToSql, parseFilter } from './filter';
import { readOperations, toStr } from './patch';

export const GROUP_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:Group';

interface Row {
  id: string;
  external_id: string | null;
  display_name: string;
  created_at: Date;
  updated_at: Date;
  members: { value: string; display: string }[];
}

const SELECT = `
  select g.id, g.external_id, g.display_name, g.created_at, g.updated_at,
         coalesce(json_agg(json_build_object('value', a.id, 'display', coalesce(a.display_name, a.user_name))
                  order by a.user_name) filter (where a.id is not null), '[]') as members
    from admin_groups g
    left join admin_group_members m on m.group_id = g.id
    left join admins a on a.id = m.admin_id`;

const FILTER_COLUMNS = {
  id: { col: 'g.id', type: 'uuid' as const },
  displayName: { col: 'g.display_name' },
  externalId: { col: 'g.external_id' },
};

export function toScimGroup(r: Row, opts: { excludeMembers?: boolean } = {}) {
  return {
    schemas: [GROUP_SCHEMA],
    id: r.id,
    ...(r.external_id ? { externalId: r.external_id } : {}),
    displayName: r.display_name,
    ...(opts.excludeMembers ? {} : { members: r.members }),
    meta: {
      resourceType: 'Group',
      created: r.created_at.toISOString(),
      lastModified: r.updated_at.toISOString(),
      location: `${config.appUrl}/scim/v2/Groups/${r.id}`,
      version: `W/"${r.updated_at.getTime()}"`,
    },
  };
}

export async function getGroupRow(db: Queryable, id: string): Promise<Row> {
  if (!isUuid(id)) throw notFound('Group');
  const row = await one<Row>(`${SELECT} where g.id = $1 group by g.id`, [id], db);
  if (!row) throw notFound('Group');
  return row;
}

export async function listGroups(
  db: Queryable,
  filter: string | null,
  startIndex: number,
  count: number,
  excludeMembers: boolean,
) {
  const params: unknown[] = [];
  const where = filterToSql(parseFilter(filter), FILTER_COLUMNS, params);
  const total = (await one<{ n: number }>(`select count(*)::int as n from admin_groups g where ${where}`, params, db))!.n;
  const rows = count === 0 ? [] : await query<Row>(
    `${SELECT} where g.id in (select g.id from admin_groups g where ${where} order by g.created_at, g.id
       offset $${params.length + 1} limit $${params.length + 2})
     group by g.id order by g.created_at, g.id`,
    [...params, startIndex - 1, count],
    db,
  );
  return { total, resources: rows.map((r) => toScimGroup(r, { excludeMembers })) };
}

function memberIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((m) => toStr((m as Record<string, unknown>)?.value))
    .filter((v): v is string => Boolean(v && isUuid(v)));
}

async function addMembers(db: Queryable, groupId: string, ids: string[]) {
  if (!ids.length) return 0;
  // Only real admins can be members; unknown ids are ignored like Entra expects.
  const res = await db.query(
    `insert into admin_group_members (group_id, admin_id)
     select $1, a.id from admins a where a.id = any($2::uuid[])
     on conflict do nothing`,
    [groupId, ids],
  );
  return res.rowCount ?? 0;
}

async function removeMembers(db: Queryable, groupId: string, ids: string[] | 'all') {
  if (ids === 'all') return (await db.query('delete from admin_group_members where group_id = $1', [groupId])).rowCount ?? 0;
  if (!ids.length) return 0;
  return (
    (await db.query('delete from admin_group_members where group_id = $1 and admin_id = any($2::uuid[])', [groupId, ids]))
      .rowCount ?? 0
  );
}

export async function insertGroup(db: Queryable, body: unknown): Promise<Row> {
  const b = (body ?? {}) as Record<string, unknown>;
  const displayName = toStr(b.displayName)?.trim();
  if (!displayName) throw new ScimError(400, 'displayName is required', 'invalidValue');
  await assertNameFree(db, displayName, null);
  const created = await one<{ id: string }>(
    'insert into admin_groups (external_id, display_name) values ($1, $2) returning id',
    [toStr(b.externalId), displayName],
    db,
  );
  await addMembers(db, created!.id, memberIds(b.members));
  return getGroupRow(db, created!.id);
}

export async function replaceGroup(db: Queryable, id: string, body: unknown): Promise<Row> {
  await getGroupRow(db, id);
  const b = (body ?? {}) as Record<string, unknown>;
  const displayName = toStr(b.displayName)?.trim();
  if (!displayName) throw new ScimError(400, 'displayName is required', 'invalidValue');
  await assertNameFree(db, displayName, id);
  await db.query('update admin_groups set display_name = $2, external_id = $3, updated_at = now() where id = $1', [
    id,
    displayName,
    toStr(b.externalId),
  ]);
  await removeMembers(db, id, 'all');
  await addMembers(db, id, memberIds(b.members));
  return getGroupRow(db, id);
}

export interface GroupPatchSummary {
  added: number;
  removed: number;
  renamed: boolean;
  ignored: string[];
}

export async function patchGroup(db: Queryable, id: string, body: unknown): Promise<{ row: Row; summary: GroupPatchSummary }> {
  await getGroupRow(db, id);
  const summary: GroupPatchSummary = { added: 0, removed: 0, renamed: false, ignored: [] };

  const rename = async (v: unknown) => {
    const name = toStr(v)?.trim();
    if (!name) throw new ScimError(400, 'displayName cannot be empty', 'invalidValue');
    await assertNameFree(db, name, id);
    await db.query('update admin_groups set display_name = $2 where id = $1', [id, name]);
    summary.renamed = true;
  };

  for (const op of readOperations(body)) {
    const path = op.path?.trim();
    const filtered = path && /^members\[\s*value\s+eq\s+"([^"]+)"\s*\]$/i.exec(path);
    if (filtered) {
      if (op.op !== 'remove') throw new ScimError(400, 'Only remove is supported on a filtered members path', 'invalidPath');
      summary.removed += await removeMembers(db, id, isUuid(filtered[1]!) ? [filtered[1]!] : []);
    } else if (path?.toLowerCase() === 'members') {
      if (op.op === 'add') summary.added += await addMembers(db, id, memberIds(op.value));
      else if (op.op === 'remove') summary.removed += await removeMembers(db, id, op.value === undefined ? 'all' : memberIds(op.value));
      else {
        summary.removed += await removeMembers(db, id, 'all');
        summary.added += await addMembers(db, id, memberIds(op.value));
      }
    } else if (path?.toLowerCase() === 'displayname') {
      await rename(op.value);
    } else if (path?.toLowerCase() === 'externalid') {
      await db.query('update admin_groups set external_id = $2 where id = $1', [id, toStr(op.value)]);
    } else if (!path && op.value && typeof op.value === 'object') {
      const v = op.value as Record<string, unknown>;
      if ('displayName' in v) await rename(v.displayName);
      if ('externalId' in v) await db.query('update admin_groups set external_id = $2 where id = $1', [id, toStr(v.externalId)]);
      if ('members' in v) summary.added += await addMembers(db, id, memberIds(v.members));
    } else {
      summary.ignored.push(path ?? '(no path)');
    }
  }
  await db.query('update admin_groups set updated_at = now() where id = $1', [id]);
  return { row: await getGroupRow(db, id), summary };
}

async function assertNameFree(db: Queryable, name: string, exceptId: string | null) {
  const clash = await one<{ id: string }>(
    'select id from admin_groups where lower(display_name) = lower($1) and ($2::uuid is null or id <> $2::uuid)',
    [name, exceptId],
    db,
  );
  if (clash) throw new ScimError(409, `Group ${name} already exists`, 'uniqueness');
}
