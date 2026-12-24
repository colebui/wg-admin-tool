import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb, scimClient } from './helpers';
import { closePool, query } from '@/lib/db';
import { getAdmin } from '@/lib/admins';
import { createToken, revokeToken } from '@/lib/tokens';

let call: Awaited<ReturnType<typeof scimClient>>['call'];

beforeAll(async () => {
  await resetDb();
  ({ call } = await scimClient());
});
afterAll(closePool);

const user = (userName: string, extra: Record<string, unknown> = {}) => ({
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
  userName,
  externalId: `ext-${userName}`,
  active: true,
  displayName: userName.split('@')[0],
  name: { givenName: 'Test', familyName: 'User' },
  emails: [{ primary: true, type: 'work', value: userName }],
  ...extra,
});

describe('SCIM auth', () => {
  it('rejects missing, wrong and revoked tokens', async () => {
    expect((await call('GET', '/Users', undefined, '')).status).toBe(401);
    expect((await call('GET', '/Users', undefined, 'scim_nope')).status).toBe(401);
    const t = await createToken('scim', 'temp', null);
    expect((await call('GET', '/Users', undefined, t.token)).status).toBe(200);
    await revokeToken(t.id);
    expect((await call('GET', '/Users', undefined, t.token)).status).toBe(401);
  });
});

describe('SCIM discovery', () => {
  it('serves ServiceProviderConfig, ResourceTypes and Schemas', async () => {
    const spc = await call('GET', '/ServiceProviderConfig');
    expect(spc.status).toBe(200);
    expect(spc.body.patch.supported).toBe(true);
    expect((await call('GET', '/ResourceTypes')).body.totalResults).toBe(2);
    expect((await call('GET', '/Schemas')).body.Resources).toHaveLength(2);
    expect(spc.headers.get('content-type')).toBe('application/scim+json');
  });
});

describe('SCIM Users (Entra provisioning flow)', () => {
  let id: string;

  it('finds nobody, then creates the user', async () => {
    const miss = await call('GET', `/Users?filter=${encodeURIComponent('userName eq "ada@contoso.com"')}`);
    expect(miss.body).toMatchObject({ totalResults: 0, Resources: [] });
    const created = await call('POST', '/Users', user('ada@contoso.com'));
    expect(created.status).toBe(201);
    expect(created.headers.get('location')).toContain(`/scim/v2/Users/${created.body.id}`);
    expect(created.body).toMatchObject({ userName: 'ada@contoso.com', active: true, externalId: 'ext-ada@contoso.com' });
    id = created.body.id;
  });

  it('matches filters case-insensitively and by externalId', async () => {
    const byName = await call('GET', `/Users?filter=${encodeURIComponent('userName eq "ADA@contoso.com"')}`);
    expect(byName.body.totalResults).toBe(1);
    const byExt = await call('GET', `/Users?filter=${encodeURIComponent('externalId eq "ext-ada@contoso.com"')}`);
    expect(byExt.body.Resources[0].id).toBe(id);
  });

  it('returns 409 for a duplicate userName and 404 for unknown ids', async () => {
    const dup = await call('POST', '/Users', user('Ada@Contoso.com'));
    expect(dup.status).toBe(409);
    expect(dup.body.scimType).toBe('uniqueness');
    expect((await call('GET', '/Users/not-a-uuid')).status).toBe(404);
    expect((await call('GET', '/Users/00000000-0000-0000-0000-000000000000')).status).toBe(404);
  });

  it('applies PATCH and audits it', async () => {
    const res = await call('PATCH', `/Users/${id}`, {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'Replace', path: 'name.familyName', value: 'Lovelace' }, { op: 'Add', path: 'title', value: 'Engineer' }],
    });
    expect(res.status).toBe(200);
    expect(res.body.name.familyName).toBe('Lovelace');
    expect(res.body.title).toBe('Engineer');
    const [entry] = await query<{ action: string; details: { changed: string[] } }>(`select action, details from audit_log where target_id = $1 order by id desc limit 1`, [id]);
    expect(entry!.action).toBe('scim.user.update');
    expect(entry!.details.changed.sort()).toEqual(['family_name', 'title']);
  });

  it('deactivation kills open sessions immediately', async () => {
    await query(`insert into sessions (id_hash, admin_id, expires_at) values ('h1', $1, now() + interval '1 hour')`, [id]);
    const res = await call('PATCH', `/Users/${id}`, { Operations: [{ op: 'Replace', path: 'active', value: 'False' }] });
    expect(res.body.active).toBe(false);
    expect(await query('select 1 from sessions where admin_id = $1', [id])).toHaveLength(0);
    const [entry] = await query<{ action: string }>(`select action from audit_log where target_id = $1 order by id desc limit 1`, [id]);
    expect(entry!.action).toBe('scim.user.deactivate');
  });

  it('PUT replaces the resource', async () => {
    const res = await call('PUT', `/Users/${id}`, user('ada@contoso.com', { active: true, displayName: 'Ada L.' }));
    expect(res.status).toBe(200);
    expect(res.body.displayName).toBe('Ada L.');
    expect(res.body.title).toBeUndefined();
  });

  it('paginates with startIndex and count', async () => {
    for (const n of ['b', 'c', 'd']) await call('POST', '/Users', user(`${n}@contoso.com`));
    const page = await call('GET', '/Users?startIndex=2&count=2');
    expect(page.body).toMatchObject({ totalResults: 4, startIndex: 2, itemsPerPage: 2 });
    const none = await call('GET', '/Users?count=0');
    expect(none.body).toMatchObject({ totalResults: 4, itemsPerPage: 0 });
  });
});

describe('SCIM Groups and role mapping', () => {
  it('creates a group, adds and removes members the ways Entra does', async () => {
    const users = (await call('GET', '/Users')).body.Resources as { id: string; userName: string }[];
    const [a, b] = users;
    const g = await call('POST', '/Groups', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'], displayName: 'WG-Editors', externalId: 'g1', members: [] });
    expect(g.status).toBe(201);
    const gid = g.body.id;

    expect((await call('PATCH', `/Groups/${gid}`, { Operations: [{ op: 'Add', path: 'members', value: [{ value: a!.id }, { value: b!.id }, { value: 'bogus' }] }] })).status).toBe(204);
    let got = await call('GET', `/Groups/${gid}`);
    expect(got.body.members).toHaveLength(2);

    // No role yet: membership grants nothing.
    expect((await getAdmin(a!.id))!.effective_role).toBeNull();
    await query(`update admin_groups set role = 'editor' where id = $1`, [gid]);
    expect((await getAdmin(a!.id))!.effective_role).toBe('editor');

    await call('PATCH', `/Groups/${gid}`, { Operations: [{ op: 'Remove', path: `members[value eq "${a!.id}"]` }] });
    got = await call('GET', `/Groups/${gid}?excludedAttributes=members`);
    expect(got.body.members).toBeUndefined();
    expect((await getAdmin(a!.id))!.effective_role).toBeNull();
    expect((await getAdmin(b!.id))!.effective_role).toBe('editor');

    await call('PATCH', `/Groups/${gid}`, { Operations: [{ op: 'Replace', path: 'displayName', value: 'WG-Editors-Renamed' }] });
    const byName = await call('GET', `/Groups?filter=${encodeURIComponent('displayName eq "wg-editors-renamed"')}&excludedAttributes=members`);
    expect(byName.body.totalResults).toBe(1);

    expect((await call('DELETE', `/Groups/${gid}`)).status).toBe(204);
    expect((await getAdmin(b!.id))!.effective_role).toBeNull();
  });

  it('deletes users', async () => {
    const users = (await call('GET', '/Users')).body.Resources as { id: string }[];
    expect((await call('DELETE', `/Users/${users[0]!.id}`)).status).toBe(204);
    expect((await call('GET', `/Users/${users[0]!.id}`)).status).toBe(404);
  });

  it('stores a name with characters Postgres refuses', async () => {
    const r = await call('POST', '/Users', { schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'], userName: 'odd@contoso.com', displayName: 'O\0dd \uD83D', active: true });
    expect(r.status).toBe(201);
    expect(r.body.displayName).toBe('Odd \uFFFD');
  });
  it('reports malformed bodies as SCIM errors', async () => {
    const res = await call('PATCH', '/Groups/00000000-0000-0000-0000-000000000000', { nope: true });
    expect(res.status).toBe(404);
    const bad = await call('POST', '/Groups', { members: [] });
    expect(bad.status).toBe(400);
    expect(bad.body.schemas).toEqual(['urn:ietf:params:scim:api:messages:2.0:Error']);
  });
});
