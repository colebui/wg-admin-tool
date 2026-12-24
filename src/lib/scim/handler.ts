import { tx, pool } from '../db';
import { recordAudit } from '../audit';
import { metaFromHeaders } from '../request';
import { storableJson } from '../text';
import { bearer, verifyToken } from '../tokens';
import { config } from '../config';
import { SCIM_CONTENT_TYPE, ScimError } from './errors';
import * as users from './users';
import * as groups from './groups';
import { serviceProviderConfig, resourceTypes, schemas } from './discovery';

const LIST_SCHEMA = 'urn:ietf:params:scim:api:messages:2.0:ListResponse';
const MAX_COUNT = 200;

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': SCIM_CONTENT_TYPE, 'cache-control': 'no-store', ...extra },
  });
}

function list(total: number, startIndex: number, resources: unknown[]) {
  return json({ schemas: [LIST_SCHEMA], totalResults: total, startIndex, itemsPerPage: resources.length, Resources: resources });
}

function paging(url: URL) {
  const startIndex = Math.max(1, Number.parseInt(url.searchParams.get('startIndex') ?? '1', 10) || 1);
  const rawCount = url.searchParams.get('count');
  const count = rawCount === null ? 100 : Math.min(MAX_COUNT, Math.max(0, Number.parseInt(rawCount, 10) || 0));
  return { startIndex, count };
}

async function readJson(req: Request): Promise<unknown> {
  try {
    return storableJson(await req.json());
  } catch {
    throw new ScimError(400, 'Body is not valid JSON', 'invalidSyntax');
  }
}

/**
 * SCIM 2.0 service provider (RFC 7643/7644), shaped around what Microsoft Entra ID's
 * provisioning service sends. Framework-agnostic: takes a Request, returns a Response.
 */
export async function handleScim(req: Request, segments: string[]): Promise<Response> {
  try {
    if (config.publicDemo) return json(new ScimError(403, 'SCIM is turned off in the public demo').toJSON(), 403);
    const token = await verifyToken('scim', bearer(req));
    if (!token) {
      return json(new ScimError(401, 'A valid SCIM bearer token is required').toJSON(), 401, {
        'www-authenticate': 'Bearer realm="scim"',
      });
    }

    const url = new URL(req.url);
    const method = req.method.toUpperCase();
    const [resource, id, ...rest] = segments;
    if (rest.length) throw new ScimError(404, 'Unknown endpoint');
    const meta = metaFromHeaders(req.headers);

    const audit = (
      db: Parameters<typeof recordAudit>[1],
      action: string,
      target: { type: string; id: string; name: string | null },
      details: Record<string, unknown> = {},
    ) =>
      recordAudit(
        {
          actorType: 'scim',
          actorId: token.id,
          actorName: token.name,
          action,
          targetType: target.type,
          targetId: target.id,
          targetName: target.name,
          ip: meta.ip,
          userAgent: meta.userAgent,
          details,
        },
        db,
      );

    switch (resource) {
      case 'ServiceProviderConfig':
        return json(serviceProviderConfig(config.appUrl));
      case 'ResourceTypes':
        return json(resourceTypes(config.appUrl));
      case 'Schemas':
        return json(schemas());

      case 'Users': {
        if (!id && method === 'GET') {
          const { startIndex, count } = paging(url);
          const r = await users.listUsers(pool(), url.searchParams.get('filter'), startIndex, count);
          return list(r.total, startIndex, r.resources);
        }
        if (!id && method === 'POST') {
          const fields = users.fieldsFromResource(await readJson(req));
          const row = await tx(async (db) => {
            const created = await users.insertUser(db, fields);
            await audit(db, 'scim.user.create', { type: 'admin', id: created.id, name: created.user_name }, {
              userName: created.user_name,
              externalId: created.external_id,
              active: created.active,
            });
            return created;
          });
          const body = users.toScimUser(row);
          return json(body, 201, { location: body.meta.location });
        }
        if (id && method === 'GET') return json(users.toScimUser(await users.getUserRow(pool(), id)));
        if (id && (method === 'PUT' || method === 'PATCH')) {
          const body = await readJson(req);
          const row = await tx(async (db) => {
            const current = await users.getUserRow(db, id);
            const before = users.rowToFields(current);
            const { next, ignored } =
              method === 'PUT' ? { next: users.fieldsFromResource(body), ignored: [] } : users.applyUserPatch(before, body);
            const updated = await users.updateUser(db, id, next);
            const changed = users.diffFields(before, next);
            const action =
              before.active && !next.active ? 'scim.user.deactivate' : !before.active && next.active ? 'scim.user.reactivate' : 'scim.user.update';
            await audit(db, action, { type: 'admin', id, name: updated.user_name }, {
              method,
              changed,
              ...(ignored.length ? { ignored } : {}),
            });
            return updated;
          });
          return json(users.toScimUser(row));
        }
        if (id && method === 'DELETE') {
          await tx(async (db) => {
            const row = await users.getUserRow(db, id);
            await db.query('delete from admins where id = $1', [id]);
            await audit(db, 'scim.user.delete', { type: 'admin', id, name: row.user_name }, { userName: row.user_name });
          });
          return json(null, 204);
        }
        break;
      }

      case 'Groups': {
        if (!id && method === 'GET') {
          const { startIndex, count } = paging(url);
          const exclude = (url.searchParams.get('excludedAttributes') ?? '').toLowerCase().includes('members');
          const r = await groups.listGroups(pool(), url.searchParams.get('filter'), startIndex, count, exclude);
          return list(r.total, startIndex, r.resources);
        }
        if (!id && method === 'POST') {
          const body = await readJson(req);
          const row = await tx(async (db) => {
            const created = await groups.insertGroup(db, body);
            await audit(db, 'scim.group.create', { type: 'group', id: created.id, name: created.display_name }, {
              members: created.members.length,
            });
            return created;
          });
          const res = groups.toScimGroup(row);
          return json(res, 201, { location: res.meta.location });
        }
        if (id && method === 'GET') {
          const exclude = (url.searchParams.get('excludedAttributes') ?? '').toLowerCase().includes('members');
          return json(groups.toScimGroup(await groups.getGroupRow(pool(), id), { excludeMembers: exclude }));
        }
        if (id && method === 'PUT') {
          const body = await readJson(req);
          const row = await tx(async (db) => {
            const updated = await groups.replaceGroup(db, id, body);
            await audit(db, 'scim.group.replace', { type: 'group', id, name: updated.display_name }, {
              members: updated.members.length,
            });
            return updated;
          });
          return json(groups.toScimGroup(row));
        }
        if (id && method === 'PATCH') {
          const body = await readJson(req);
          const { row } = await tx(async (db) => {
            const result = await groups.patchGroup(db, id, body);
            await audit(db, 'scim.group.update', { type: 'group', id, name: result.row.display_name }, { ...result.summary });
            return result;
          });
          // Entra accepts 204 for group PATCH and it saves serialising large member lists.
          void row;
          return json(null, 204);
        }
        if (id && method === 'DELETE') {
          await tx(async (db) => {
            const row = await groups.getGroupRow(db, id);
            await db.query('delete from admin_groups where id = $1', [id]);
            await audit(db, 'scim.group.delete', { type: 'group', id, name: row.display_name }, {
              members: row.members.length,
            });
          });
          return json(null, 204);
        }
        break;
      }
    }
    throw new ScimError(404, 'Unknown endpoint');
  } catch (err) {
    if (err instanceof ScimError) return json(err.toJSON(), err.status);
    console.error('[scim] unexpected error', err);
    return json(new ScimError(500, 'Internal error').toJSON(), 500);
  }
}
