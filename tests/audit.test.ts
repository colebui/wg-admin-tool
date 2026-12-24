import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, query, pool } from '@/lib/db';
import { listAudit, recordAudit, verifyAuditChain } from '@/lib/audit';

beforeAll(resetDb);
afterAll(closePool);

describe('audit log', () => {
  it('chains entries and verifies', async () => {
    for (let i = 0; i < 5; i++) await recordAudit({ actorType: 'system', action: `test.${i}`, details: { i, nested: { b: 2, a: 1 } } });
    const rows = await query<{ prev_hash: string | null; hash: string }>('select prev_hash, hash from audit_log order by id');
    expect(rows[0]!.prev_hash).toBeNull();
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.prev_hash).toBe(rows[i - 1]!.hash);
    expect(await verifyAuditChain()).toMatchObject({ ok: true, checked: 5 });
  });

  it('stays consistent under concurrent writers', async () => {
    await Promise.all(Array.from({ length: 20 }, (_, i) => recordAudit({ actorType: 'system', action: 'concurrent', details: { i } })));
    expect(await verifyAuditChain()).toMatchObject({ ok: true, checked: 25 });
  });

  it('takes any text, and still verifies', async () => {
    await recordAudit({ actorType: 'admin', actorName: 'Half \uD83D', action: 'test.odd', targetName: 'nul \0 byte', details: { reason: 'half an emoji \uDE00', 'a\0b': ['\0'] } });
    const [last] = await listAudit({ limit: 1 });
    expect(last).toMatchObject({ actor_name: 'Half \uFFFD', target_name: 'nul  byte', details: { reason: 'half an emoji \uFFFD', ab: [''] } });
    expect(await verifyAuditChain()).toMatchObject({ ok: true, checked: 26 });
  });

  it('finds people by name only for those who can see the names', async () => {
    const person = { actorType: 'admin', actorName: 'Riley Nguyen', targetType: 'app_user', targetId: 'uid-samir', targetName: 'samir@home.example' } as const;
    await recordAudit({ ...person, action: 'appuser.view' });
    await recordAudit({ ...person, action: 'admin.group', targetType: 'group', targetId: 'g1', targetName: 'WG-Console-Owners' });
    await recordAudit({ actorType: 'scim', actorName: 'Entra provisioning', action: 'scim.user.create', targetType: 'admin', targetId: 'a1', targetName: 'Quinn Harper' });
    const found = async (q: string, privacy: boolean) => (await listAudit({ q }, privacy)).map((r) => r.action).sort();
    expect(await found('riley', false)).toEqual(['admin.group', 'appuser.view']);
    expect(await found('samir@', false)).toEqual(['appuser.view']);
    // Masked, no part of a name or an address may answer yes or no to a guess.
    for (const guess of ['riley', 'r', 'samir@', 'quinn']) {
      for (const r of await listAudit({ q: guess }, true)) expect(`${r.action} ${r.target_id} ${r.target_type === 'group' ? r.target_name : ''} ${r.actor_type === 'admin' ? '' : r.actor_name}`.toLowerCase(), guess).toContain(guess);
    }
    expect(await found('quinn', true)).toEqual([]);
    // What the page still shows can be searched for: the action, an id, a group, a service.
    expect(await found('appuser.', true)).toEqual(['appuser.view']);
    expect(await found('uid-samir', true)).toEqual(['appuser.view']);
    expect(await found('console-owners', true)).toEqual(['admin.group']);
    expect(await found('entra prov', true)).toEqual(['scim.user.create']);
    expect(await found('%', false)).toEqual([]); // a character like any other
  });

  it('is append-only at the database level', async () => {
    await expect(query(`update audit_log set action = 'x' where id = 1`)).rejects.toThrow(/append-only/);
    await expect(query(`delete from audit_log where id = 1`)).rejects.toThrow(/append-only/);
    await expect(query(`truncate audit_log`)).rejects.toThrow(/append-only/);
  });

  it('detects tampering by someone who bypasses the trigger', async () => {
    const c = await pool().connect();
    try {
      await c.query('alter table audit_log disable trigger audit_log_no_update');
      await c.query(`update audit_log set details = '{"i": 99}' where id = 3`);
      await c.query('alter table audit_log enable trigger audit_log_no_update');
    } finally {
      c.release();
    }
    const report = await verifyAuditChain();
    expect(report.ok).toBe(false);
    expect(report.firstBadId).toBe(3);
  });
});
