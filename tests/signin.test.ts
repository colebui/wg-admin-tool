import { beforeAll, afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, query, one } from '@/lib/db';
import { ownersLeft } from '@/lib/admins';
import { returnAddress } from '@/lib/oidc';
import { setSetting } from '@/lib/settings';
import { signInWithIdentity } from '@/lib/signin';

const meta = { ip: '203.0.113.9', userAgent: 'vitest' };
const policy = { bootstrapOwners: ['boss@contoso.com'], allowJit: false };
const id = (oid: string, email: string) => ({ tenantId: 'tid-1', objectId: oid, email, name: 'Someone' });

beforeAll(resetDb);
beforeEach(async () => {
  await query('delete from admin_group_members; delete from admin_groups; delete from admins');
});
afterAll(closePool);

describe('where signing in leads', () => {
  const home = 'https://admin.example.test/';
  it('is always a page of this console', () => {
    expect(returnAddress('/users?q=x#top')).toBe(`${home}users?q=x#top`);
    for (const elsewhere of ['//evil.example', '/\\evil.example/login', '/\t/evil.example', '\\\\evil.example', 'https://evil.example/', 'https:evil.example', 'javascript:alert(1)', 'http://admin.example.test/', ' //evil.example', 'https://admin.example.test.evil.example/', 'https://admin.example.test@evil.example/']) {
      expect(new URL(returnAddress(elsewhere)).origin, elsewhere).toBe(new URL(home).origin);
    }
  });
});

describe('Entra sign-in mapping', () => {
  it('refuses people who were never provisioned, and audits it', async () => {
    const r = await signInWithIdentity(id('o1', 'stranger@contoso.com'), policy, meta);
    expect(r).toEqual({ ok: false, reason: 'not_provisioned' });
    const last = await one<{ outcome: string; details: { reason: string } }>('select outcome, details from audit_log order by id desc limit 1');
    expect(last).toMatchObject({ outcome: 'denied', details: { reason: 'not_provisioned' } });
  });

  it('bootstraps the break-glass owner on first sign-in', async () => {
    const r = await signInWithIdentity(id('o2', 'Boss@Contoso.com'), policy, meta);
    expect(r.ok && r.admin.effective_role).toBe('owner');
    expect(r.ok && r.created).toBe(true);
  });

  it('links a SCIM-provisioned admin by externalId = objectId, then by subject', async () => {
    const a = await one<{ id: string }>(`insert into admins (external_id, user_name, role) values ('o3', 'ada@contoso.com', 'viewer') returning id`);
    const first = await signInWithIdentity(id('o3', 'different-upn@contoso.com'), policy, meta);
    expect(first.ok && first.linked).toBe(true);
    expect(first.ok && first.admin.id).toBe(a!.id);
    const second = await signInWithIdentity(id('o3', 'whatever@contoso.com'), policy, meta);
    expect(second.ok && second.linked).toBe(false);
  });

  it('falls back to matching userName and refuses inactive or role-less admins', async () => {
    await query(`insert into admins (user_name, role) values ('bea@contoso.com', 'editor')`);
    expect((await signInWithIdentity(id('o4', 'BEA@contoso.com'), policy, meta)).ok).toBe(true);
    await query(`insert into admins (user_name, role, active) values ('cy@contoso.com', 'owner', false)`);
    expect(await signInWithIdentity(id('o5', 'cy@contoso.com'), policy, meta)).toEqual({ ok: false, reason: 'inactive' });
    await query(`insert into admins (user_name) values ('dee@contoso.com')`);
    expect(await signInWithIdentity(id('o6', 'dee@contoso.com'), policy, meta)).toEqual({ ok: false, reason: 'no_role' });
  });

  it('JIT mode admits tenant users but gives no role until a group grants one', async () => {
    const r = await signInWithIdentity(id('o7', 'new@contoso.com'), { ...policy, allowJit: true }, meta);
    expect(r).toEqual({ ok: false, reason: 'no_role' });
    expect(await one(`select 1 from admins where source = 'jit' and lower(user_name) = 'new@contoso.com'`)).toBeTruthy();
  });

  it('gives the break-glass owner their role back only when nobody is left to do it', async () => {
    const boss = id('o10', 'boss@contoso.com');
    const role = async () => (await signInWithIdentity(boss, policy, meta).then((r) => (r.ok ? r.admin.effective_role : r.reason)));
    expect(await role()).toBe('owner');
    await query(`insert into admins (user_name, role) values ('other@contoso.com', 'owner')`);
    await query(`update admins set role = 'viewer' where lower(user_name) = 'boss@contoso.com'`);
    expect(await role()).toBe('viewer'); // someone decided that
    await query(`update admins set active = false where user_name = 'other@contoso.com'`);
    expect(await role()).toBe('owner');
  });

  it('counts a demo persona as an owner only while the data is made up', async () => {
    await query(`insert into admins (user_name, role, source) values ('persona@demo.example', 'owner', 'demo'), ('real@contoso.com', 'owner', 'scim')`);
    const left = async () => (await ownersLeft()).map((a) => a.user_name).sort();
    await setSetting('demo_data', true);
    expect(await left()).toEqual(['persona@demo.example', 'real@contoso.com']);
    await setSetting('demo_data', null);
    expect(await left()).toEqual(['real@contoso.com']);
  });

  it('does not let a different Entra user take over a linked account by email', async () => {
    await signInWithIdentity(id('o8', 'boss@contoso.com'), policy, meta); // creates + links boss to o8
    // Another object id claiming the same email must not reuse the linked row.
    const r = await signInWithIdentity(id('o9', 'boss@contoso.com'), { bootstrapOwners: [], allowJit: false }, meta);
    expect(r).toEqual({ ok: false, reason: 'not_provisioned' });
  });
});
