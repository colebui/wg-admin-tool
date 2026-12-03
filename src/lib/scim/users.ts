import { one, query, type Queryable } from '../db';
import { config } from '../config';
import { ScimError, isUuid, notFound } from './errors';
import { filterToSql, parseFilter } from './filter';
import { readOperations, toBool, toStr } from './patch';

export const USER_SCHEMA = 'urn:ietf:params:scim:schemas:core:2.0:User';
const ENTERPRISE_SCHEMA = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User';

interface Row {
  id: string;
  external_id: string | null;
  user_name: string;
  display_name: string | null;
  given_name: string | null;
  family_name: string | null;
  email: string | null;
  title: string | null;
  active: boolean;
  created_at: Date;
  updated_at: Date;
  groups: { value: string; display: string }[];
}

/** The writable attributes this server stores. */
export interface UserFields {
  external_id: string | null;
  user_name: string;
  display_name: string | null;
  given_name: string | null;
  family_name: string | null;
  email: string | null;
  title: string | null;
  active: boolean;
}

const SELECT = `
  select a.id, a.external_id, a.user_name, a.display_name, a.given_name, a.family_name, a.email, a.title,
         a.active, a.created_at, a.updated_at,
         coalesce(json_agg(json_build_object('value', g.id, 'display', g.display_name) order by g.display_name)
                  filter (where g.id is not null), '[]') as groups
    from admins a
    left join admin_group_members m on m.admin_id = a.id
    left join admin_groups g on g.id = m.group_id`;

const FILTER_COLUMNS = {
  id: { col: 'a.id', type: 'uuid' as const },
  userName: { col: 'a.user_name' },
  externalId: { col: 'a.external_id' },
  displayName: { col: 'a.display_name' },
  'name.givenName': { col: 'a.given_name' },
  'name.familyName': { col: 'a.family_name' },
  'emails.value': { col: 'a.email' },
  emails: { col: 'a.email' },
  active: { col: 'a.active', type: 'bool' as const },
};

export function toScimUser(r: Row) {
  return {
    schemas: [USER_SCHEMA],
    id: r.id,
    ...(r.external_id ? { externalId: r.external_id } : {}),
    userName: r.user_name,
    active: r.active,
    ...(r.display_name ? { displayName: r.display_name } : {}),
    ...(r.title ? { title: r.title } : {}),
    name: {
      ...(r.given_name ? { givenName: r.given_name } : {}),
      ...(r.family_name ? { familyName: r.family_name } : {}),
      formatted: [r.given_name, r.family_name].filter(Boolean).join(' ') || r.display_name || r.user_name,
    },
    emails: r.email ? [{ value: r.email, type: 'work', primary: true }] : [],
    groups: r.groups,
    meta: {
      resourceType: 'User',
      created: r.created_at.toISOString(),
      lastModified: r.updated_at.toISOString(),
      location: `${config.appUrl}/scim/v2/Users/${r.id}`,
      version: `W/"${r.updated_at.getTime()}"`,
    },
  };
}

export type ScimUser = ReturnType<typeof toScimUser>;

export async function getUserRow(db: Queryable, id: string): Promise<Row> {
  if (!isUuid(id)) throw notFound('User');
  const row = await one<Row>(`${SELECT} where a.id = $1 group by a.id`, [id], db);
  if (!row) throw notFound('User');
  return row;
}

export async function listUsers(db: Queryable, filter: string | null, startIndex: number, count: number) {
  const params: unknown[] = [];
  const where = filterToSql(parseFilter(filter), FILTER_COLUMNS, params);
  // SCIM is the provisioning surface for real directory users; demo personas are not exposed.
  const base = `from admins a where ${where} and a.source <> 'demo'`;
  const total = (await one<{ n: number }>(`select count(*)::int as n ${base}`, params, db))!.n;
  const rows = count === 0 ? [] : await query<Row>(
    `${SELECT} where a.id in (select a.id ${base} order by a.created_at, a.id offset $${params.length + 1} limit $${params.length + 2})
     group by a.id order by a.created_at, a.id`,
    [...params, startIndex - 1, count],
    db,
  );
  return { total, resources: rows.map(toScimUser) };
}

/** Reads a full User resource (POST / PUT body) into storable fields. */
export function fieldsFromResource(body: unknown): UserFields {
  const b = (body ?? {}) as Record<string, unknown>;
  const userName = toStr(b.userName)?.trim();
  if (!userName) throw new ScimError(400, 'userName is required', 'invalidValue');
  const name = (b.name ?? {}) as Record<string, unknown>;
  const emails = Array.isArray(b.emails) ? (b.emails as Record<string, unknown>[]) : [];
  const email = emails.find((e) => e.primary === true || e.primary === 'True') ?? emails.find((e) => e.type === 'work') ?? emails[0];
  return {
    external_id: toStr(b.externalId),
    user_name: userName,
    display_name: toStr(b.displayName),
    given_name: toStr(name.givenName),
    family_name: toStr(name.familyName),
    email: toStr(email?.value) ?? (userName.includes('@') ? userName : null),
    title: toStr(b.title),
    active: b.active === undefined ? true : toBool(b.active),
  };
}

/** Applies PatchOp operations to the current fields. Unknown attributes are ignored and reported. */
export function applyUserPatch(current: UserFields, body: unknown): { next: UserFields; ignored: string[] } {
  const next = { ...current };
  const ignored: string[] = [];

  const set = (rawPath: string, value: unknown, op: string) => {
    const path = rawPath.replace(`${ENTERPRISE_SCHEMA}:`, 'enterprise:').replace(`${USER_SCHEMA}:`, '');
    const v = op === 'remove' ? null : value;
    switch (path.toLowerCase()) {
      case 'active':
        next.active = op === 'remove' ? false : toBool(v);
        return;
      case 'username': {
        const s = toStr(v)?.trim();
        if (!s) throw new ScimError(400, 'userName cannot be empty', 'invalidValue');
        next.user_name = s;
        return;
      }
      case 'externalid':
        next.external_id = toStr(v);
        return;
      case 'displayname':
        next.display_name = toStr(v);
        return;
      case 'title':
        next.title = toStr(v);
        return;
      case 'name.givenname':
        next.given_name = toStr(v);
        return;
      case 'name.familyname':
        next.family_name = toStr(v);
        return;
      case 'name.formatted':
        return; // derived
      case 'emails':
        if (Array.isArray(v)) next.email = toStr((v[0] as Record<string, unknown> | undefined)?.value);
        else next.email = null;
        return;
      default:
        if (/^emails\[.*\]\.value$/i.test(path) || /^emails\[.*\]$/i.test(path)) {
          next.email = typeof v === 'object' && v ? toStr((v as Record<string, unknown>).value) : toStr(v);
          return;
        }
        if (path.toLowerCase() === 'name' && v && typeof v === 'object') {
          const n = v as Record<string, unknown>;
          if ('givenName' in n) next.given_name = toStr(n.givenName);
          if ('familyName' in n) next.family_name = toStr(n.familyName);
          return;
        }
        ignored.push(rawPath);
    }
  };

  for (const op of readOperations(body)) {
    if (op.path) {
      set(op.path, op.value, op.op);
    } else if (op.value && typeof op.value === 'object' && op.op !== 'remove') {
      // No path: value is a partial resource, e.g. { "active": false } or { "name.givenName": "Ada" }.
      for (const [k, v] of Object.entries(op.value as Record<string, unknown>)) set(k, v, op.op);
    } else {
      throw new ScimError(400, 'remove requires a path', 'noTarget');
    }
  }
  return { next, ignored };
}

export async function insertUser(db: Queryable, f: UserFields): Promise<Row> {
  await assertUserNameFree(db, f.user_name, null);
  const res = await one<{ id: string }>(
    `insert into admins (external_id, user_name, display_name, given_name, family_name, email, title, active, source)
     values ($1,$2,$3,$4,$5,$6,$7,$8,'scim') returning id`,
    [f.external_id, f.user_name, f.display_name, f.given_name, f.family_name, f.email, f.title, f.active],
    db,
  );
  return getUserRow(db, res!.id);
}

export async function updateUser(db: Queryable, id: string, f: UserFields): Promise<Row> {
  await assertUserNameFree(db, f.user_name, id);
  await db.query(
    `update admins set external_id=$2, user_name=$3, display_name=$4, given_name=$5, family_name=$6, email=$7,
       title=$8, active=$9, updated_at=now() where id=$1`,
    [id, f.external_id, f.user_name, f.display_name, f.given_name, f.family_name, f.email, f.title, f.active],
  );
  // Deprovisioning takes effect immediately: kill every open session.
  if (!f.active) await db.query('delete from sessions where admin_id = $1', [id]);
  return getUserRow(db, id);
}

export const rowToFields = (r: Row): UserFields => ({
  external_id: r.external_id,
  user_name: r.user_name,
  display_name: r.display_name,
  given_name: r.given_name,
  family_name: r.family_name,
  email: r.email,
  title: r.title,
  active: r.active,
});

async function assertUserNameFree(db: Queryable, userName: string, exceptId: string | null) {
  const clash = await one<{ id: string }>(
    'select id from admins where lower(user_name) = lower($1) and ($2::uuid is null or id <> $2::uuid)',
    [userName, exceptId],
    db,
  );
  if (clash) throw new ScimError(409, `userName ${userName} already exists`, 'uniqueness');
}

export function diffFields(a: UserFields, b: UserFields): string[] {
  return (Object.keys(a) as (keyof UserFields)[]).filter((k) => a[k] !== b[k]);
}
