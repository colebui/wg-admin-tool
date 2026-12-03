import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, query, one } from '@/lib/db';
import { addSampleUsage, clearSampleUsage } from '../scripts/sample-usage';

beforeAll(resetDb);
afterAll(closePool);

describe('sample usage for existing users', () => {
  it('adds tagged usage for every user, starting no earlier than sign-up, and clears only those rows', async () => {
    await query(
      `insert into app_users (uid, is_anonymous, plan, created_at) values
         ('u-old', false, 'free', now() - interval '200 days'), ('u-new', true, 'free', now() - interval '6 days')`,
    );
    await query(
      `insert into usage_events (id, uid, occurred_at, provider, model, operation, cost_usd)
       values ('real-1', 'u-new', now(), 'openai', 'gpt-4o', 'place_content', 0.01)`,
    );

    const r = await addSampleUsage({ days: 30 });
    expect(r.users).toBe(2);
    expect(r.events).toBeGreaterThan(0);

    const perUser = await query<{ uid: string; n: number; first: Date }>(
      `select uid, count(*)::int n, min(occurred_at) first from usage_events where id like 'sample-%' group by uid`,
    );
    expect(perUser.map((p) => p.uid).sort()).toEqual(['u-new', 'u-old']);
    const fresh = perUser.find((p) => p.uid === 'u-new')!;
    expect(Date.now() - fresh.first.getTime()).toBeLessThan(7 * 86_400_000);

    await expect(addSampleUsage({ days: 30 })).rejects.toThrow(/already exists/);

    expect(await clearSampleUsage()).toBe(r.events);
    const left = await one<{ n: number }>(`select count(*)::int n from usage_events`);
    expect(left?.n).toBe(1);
  });
});
