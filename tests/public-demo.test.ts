import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, one, query } from '@/lib/db';
import { config } from '@/lib/config';
import { metaFromHeaders } from '@/lib/request';
import { handleScim } from '@/lib/scim/handler';
import { createToken } from '@/lib/tokens';
import { resetPublicDemo } from '@/lib/demo-reset';
import { verifyAuditChain } from '@/lib/audit';
import { hit, LIMITS, allowRequest } from '@/lib/rate-limit';
import { funnelsPage } from '@/lib/funnels';
import { riskTotals } from '@/lib/risk';
import { getSetting, setSetting } from '@/lib/settings';
import { planUse } from '@/lib/token-use';
import { NextRequest } from 'next/server';
import { GET as callback } from '@/app/auth/callback/route';
import { holdsRealData, migrate, pendingMigrations } from '../scripts/migrate';
import { seedDemo } from '../scripts/seed';
import { prepareDemoDatabase } from '../scripts/vercel-build';

const saved = { ...process.env };
beforeAll(resetDb);
afterEach(() => {
  process.env = { ...saved };
});
afterAll(closePool);

describe('public demo mode', () => {
  it('forces demo sign-in and masking, keeps Entra for bootstrap owners only, and ignores World Guide settings', () => {
    Object.assign(process.env, {
      PUBLIC_DEMO: 'true', DEMO_LOGIN: 'false', FORCE_PRIVACY_MODE: 'false', ALLOW_JIT_SIGNIN: 'true',
      ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's',
      WORLD_GUIDE_ADMIN_API_URL: 'https://example.test', WORLD_GUIDE_ADMIN_API_KEY: 'k',
    });
    expect(config.demoLogin).toBe(true);
    expect(config.forcePrivacyMode).toBe(true);
    expect(config.entra.configured).toBe(true);
    expect(config.allowJit).toBe(false);
    expect(config.worldGuide.configured).toBe(false);
  });

  it('rate-limits per visitor without storing their IP', async () => {
    const now = new Date('2026-12-05T12:00:30Z');
    const { limit } = LIMITS.signIn;
    for (let i = 0; i < limit; i++) expect(await hit('signIn', '203.0.113.7', now)).toBe(true);
    expect(await hit('signIn', '203.0.113.7', now)).toBe(false);
    expect(await hit('signIn', '198.51.100.4', now)).toBe(true); // another visitor
    expect(await hit('signIn', '203.0.113.7', new Date('2026-12-05T12:01:05Z'))).toBe(true); // next window
    const stored = await one<{ n: number }>(`select count(*)::int n from rate_limits where key like '%203.0.113%'`);
    expect(stored!.n).toBe(0);
  });

  it('only rate-limits in the public demo', async () => {
    const h = new Headers({ 'x-forwarded-for': '192.0.2.1' });
    for (let i = 0; i < LIMITS.signIn.limit + 2; i++) expect(await allowRequest('signIn', h)).toBe(true);
    process.env.PUBLIC_DEMO = 'true';
    expect(await allowRequest('signIn', h)).toBe(true);
  });

  it('writes down only so many failed sign-ins per visitor, and only so much of each', async () => {
    process.env.PUBLIC_DEMO = 'true';
    const entries = async () => (await one<{ n: number; longest: number }>(`select count(*)::int as n, max(length(details::text))::int as longest from audit_log where action = 'auth.login' and outcome = 'failure'`))!;
    const from = (ip: string) => callback(new NextRequest(`https://admin.example.test/auth/callback?error=${'x'.repeat(5000)}`, { headers: { 'x-forwarded-for': ip } }));
    const before = await entries();
    for (let i = 0; i < LIMITS.signIn.limit + 5; i++) {
      const res = await from('203.0.113.50');
      expect(res.headers.get('location')).toBe('https://admin.example.test/login?error=sso_failed');
    }
    const after = await entries();
    // The minute can turn halfway, and then the count starts over.
    expect(after.n - before.n).toBeGreaterThanOrEqual(LIMITS.signIn.limit);
    expect(after.n - before.n).toBeLessThan(LIMITS.signIn.limit + 5);
    expect(after.longest).toBeLessThan(500);
  });

  it("doesn't keep visitors' IP addresses", () => {
    const h = new Headers({ 'x-forwarded-for': '203.0.113.9', 'user-agent': 'test' });
    expect(metaFromHeaders(h).ip).toBe('203.0.113.9');
    process.env.PUBLIC_DEMO = 'true';
    expect(metaFromHeaders(h)).toEqual({ ip: null, userAgent: 'test' });
  });

  it('turns SCIM off even with a valid token', async () => {
    const { token } = await createToken('scim', 'test', null);
    process.env.PUBLIC_DEMO = 'true';
    const res = await handleScim(new Request('https://x.test/scim/v2/Users', { headers: { authorization: `Bearer ${token}` } }), ['Users']);
    expect(res.status).toBe(403);
  });

  it('reset refuses without PUBLIC_DEMO, and otherwise rebuilds a fresh, valid dataset', async () => {
    await expect(resetPublicDemo()).rejects.toThrow(/PUBLIC_DEMO/);
    process.env.PUBLIC_DEMO = 'true';
    Object.assign(process.env, { NODE_ENV: 'production' });
    const r = await resetPublicDemo();
    expect(r.ok).toBe(true);
    const counts = await one<{ users: number; events: number; personas: number }>(
      `select (select count(*)::int from app_users) users, (select count(*)::int from usage_events) events,
              (select count(*)::int from admins where source = 'demo') personas`,
    );
    expect(counts).toMatchObject({ users: 196, personas: 3 }); // 96 who spend something, and 100 who just looked at the app
    expect(counts!.events).toBeGreaterThan(3000);
    // Everyone has tokens, and without a plan nobody used more than they get, plus what they bought. A famous place can take a few more.
    const tokens = await one<{ prices: number; unknown: number; beyond: number }>(
      `select (select count(*)::int from token_prices) as prices, (select count(*)::int from app_users where not auth_deleted and not coalesce(tokens_resets_at > now(), false)) as unknown,
              (select max(used - 250 - 50 * months - coalesce(bought, 0))::float8 from (select uid, sum(used) as used, count(*) as months from token_months join app_users using (uid) where plan = 'free' group by uid) m
                 left join (select target_uid as uid, sum((details->>'tokens')::int) as bought from app_audit_events where action = 'tokens.buy' group by 1) b using (uid)) as beyond`,
    );
    expect(tokens).toMatchObject({ prices: 11, unknown: 0 });
    expect(tokens!.beyond).toBeLessThan(25);
    expect((await planUse()).map((p) => [p.plan, p.people > 5]).sort()).toEqual([['free', true], ['plus', true], ['pro', true]]);
    // One account for each thing that a score can lead to, whatever day it is.
    expect(await riskTotals()).toMatchObject({ accounts: expect.any(Number), now: { check: 1, block: 1, review: 1 }, worst: { block: 2 } });
    // Every funnel has someone at its end, and someone who stopped before it.
    const { people, trial, funnels } = await funnelsPage(90);
    expect(people.length).toBeGreaterThan(80);
    for (const f of [{ label: 'trial', stages: trial }, ...funnels]) {
      expect(f.stages.at(-1)!.people, f.label).toBeGreaterThan(0);
      if (f.label !== 'Another city') expect(f.stages.at(-1)!.people, f.label).toBeLessThan(f.stages[0]!.people);
    }
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it('rebuilds the demo on deploy only when a production build brings new migrations', async () => {
    const quiet = { log: () => {} };
    const latest = async () => (await one<{ name: string }>('select name from schema_migrations order by name desc limit 1'))!.name;
    // Pretend this deploy adds the newest migration, and mark the data so a rebuild shows.
    await query('delete from schema_migrations where name = $1', [await latest()]);
    await query(`update app_users set plan = 'free'`);
    const pending = await pendingMigrations();
    expect(pending).toHaveLength(1);

    for (const env of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: 'preview', PUBLIC_DEMO: 'true' }, { PUBLIC_DEMO: 'true' }]) {
      process.env = { ...saved, ...env };
      expect(await prepareDemoDatabase(quiet)).toBe('skipped');
    }
    expect(await pendingMigrations()).toEqual(pending);

    process.env = { ...saved, VERCEL_ENV: 'production', PUBLIC_DEMO: 'true' };
    expect(await prepareDemoDatabase(quiet)).toBe('rebuilt');
    expect(await pendingMigrations()).toEqual([]);
    expect((await one<{ n: number }>(`select count(*)::int n from app_users where plan = 'plus'`))!.n).toBeGreaterThan(0);
    expect(await prepareDemoDatabase(quiet)).toBe('current');

    // A build that is stopped while it fills the database leaves no migration behind to show for it.
    await setSetting('demo_complete', null);
    await query('delete from usage_events');
    expect(await prepareDemoDatabase(quiet)).toBe('rebuilt');
    expect(await getSetting('demo_complete')).toBeTruthy();
    expect((await one<{ n: number }>('select count(*)::int n from usage_events'))!.n).toBeGreaterThan(5000);
  });
});

describe('a reset of the database', () => {
  it('knows data it could not bring back', async () => {
    const name = (await one<{ name: string }>('select current_database() as name'))!.name;
    expect(await holdsRealData()).toBeNull(); // the demo, from the tests above
    await setSetting('demo_data', null);
    expect(await holdsRealData()).toBe(name);
    await query('drop table console_settings cascade'); // a database from before the mark existed
    expect(await holdsRealData()).toBe(name);
    await migrate({ reset: true, log: () => {} });
    expect(await holdsRealData()).toBeNull(); // empty
    await query(`insert into app_users (uid) values ('someone')`);
    expect(await holdsRealData()).toBe(name);
    await query('drop schema public cascade; create schema public');
    expect(await holdsRealData()).toBeNull(); // not even a table
  });

  it('puts no made-up people next to anything real, whatever a first sync left behind', async () => {
    const said: string[] = [];
    for (const [table, row] of [
      ['app_timings', `insert into app_timings (id, occurred_at, action, duration_ms) values ('real', now(), 'tap_to_photos', 800)`],
      ['app_audit_events', `insert into app_audit_events (id, occurred_at, action, actor_type, source) values ('real', now(), 'trial.reset', 'admin', 'admin_api')`],
      ['admins', `insert into admins (user_name, source) values ('someone@contoso.com', 'scim')`],
    ] as const) {
      await migrate({ reset: true, log: () => {} });
      await query(row);
      await seedDemo({ log: (line: string) => void said.push(line) });
      expect(await getSetting('demo_data'), table).toBeNull();
      expect(await query('select 1 from app_users'), table).toEqual([]);
    }
    expect(said).toEqual(Array(3).fill(expect.stringContaining('Nothing was added')));
  });
});
