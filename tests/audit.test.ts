import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, query, pool } from '@/lib/db';
import { recordAudit, verifyAuditChain } from '@/lib/audit';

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
