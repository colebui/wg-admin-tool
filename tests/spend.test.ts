import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDb } from './helpers';
import { closePool, pool, query } from '@/lib/db';
import { connections, CONNECTION_GROUPS, type ConnectionRow } from '@/lib/connections';
import { creditPeriod, elevenLabsCredits, onPaceFor } from '@/lib/credits';
import { DEMO_LIMITS, lastLimitNote, limitState, parseLimits, spendingLimits } from '@/lib/limits';
import { recordAudit } from '@/lib/audit';
import { getSetting, setSetting } from '@/lib/settings';
import { createToken } from '@/lib/tokens';
import { dailyLatency } from '@/lib/traces';
import { byModel, dailySpend, spendSummary, topUsers, userTotals, windows } from '@/lib/spend';
import { insertAppAudit, insertTraces, type ApiTrace } from '@/lib/worldguide';
import { generateUsage, insertUsageRows, rng, type UsageRow } from '../scripts/usage-gen';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const call = (patch: Partial<UsageRow>): UsageRow => ({ uid: 'u1', at: minutesAgo(5), provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'place_content', cost: 0.01, ...patch });
const trace = (id: string, patch: Partial<ApiTrace>): ApiTrace => ({ id, occurredAt: minutesAgo(5).toISOString(), name: id, route: '/streamPlaceContent', status: 'ok', durationMs: 1000, ...patch });
const span = (id: string, step: string, attributes: Record<string, unknown>, patch = {}) => ({ spanId: id, name: id, depth: 1, step, startOffsetMs: 0, durationMs: 100, attributes, events: [], ...patch });

const saved = { ...process.env };
beforeEach(resetDb);
afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
afterAll(closePool);

describe('what a guide costs', () => {
  it('leaves out the trip planner and what the backend looks up by itself', async () => {
    await insertUsageRows(pool(), [
      call({ requestId: 'g1', cost: 0.02 }), call({ requestId: 'g1', provider: 'openai', model: 'tts-1-hd', operation: 'tts', cost: 0.05 }),
      call({ operation: 'itinerary_chat', cost: 0.4 }), call({ uid: 'system', operation: 'event_discovery', cost: 0.3 }), call({ uid: 'system', provider: 'google', operation: 'place_details', cost: 0.2 }),
    ]);
    const s = await spendSummary(7);
    expect(s).toMatchObject({ guides: 1, activeUsers: 1 });
    expect([s.cost, s.guideCost, s.systemCost].map((n) => Math.round(n * 100) / 100)).toEqual([0.97, 0.07, 0.5]);
    // The same on a person's own page.
    expect(await userTotals('u1')).toMatchObject({ guides: 1, guide_cost: expect.closeTo(0.07, 6), lifetime: expect.closeTo(0.47, 6) });
  });

  it('counts a guide whose text was written ahead, and one that an admin had written', async () => {
    await query(`insert into app_users (uid) values ('u1')`);
    const lookup = (patch: Partial<UsageRow>) => call({ provider: 'google', model: 'places-details-enterprise', operation: 'place_details', cost: 0.02, ...patch });
    const narration = (patch: Partial<UsageRow>) => call({ provider: 'elevenlabs', model: 'eleven_multilingual_v2', operation: 'tts', cost: 0.3, ...patch });
    await insertUsageRows(pool(), [
      lookup({ requestId: 'ahead' }), narration({ requestId: 'ahead' }),
      lookup({ requestId: 'admin', uid: 'system' }), call({ requestId: 'admin', uid: 'system', cost: 0.08 }), narration({ requestId: 'admin', uid: 'system' }),
      lookup({ requestId: 'venue', uid: 'system' }), call({ requestId: 'venue', uid: 'system', operation: 'event_discovery', cost: 0.1 }),
    ]);
    expect(await spendSummary(7)).toMatchObject({ guides: 2, guideCost: expect.closeTo(0.72, 6), cost: expect.closeTo(0.84, 6) });
    expect(await userTotals('u1')).toMatchObject({ guides: 1, guide_cost: expect.closeTo(0.32, 6), last_guide_at: expect.any(Date) });
    expect((await topUsers(7))[0]).toMatchObject({ uid: 'u1', guides: 1 });
  });
});

describe('the days a figure covers', () => {
  const daysAgo = (n: number, ms = 0) => new Date(windows(1).start.getTime() - n * 86_400_000 + ms);

  it('are the same for every figure and chart: whole days, today included', async () => {
    await query(`insert into app_users (uid) values ('u1')`);
    await insertUsageRows(pool(), [
      call({ at: daysAgo(6), cost: 1 }), // the first moment of a 7-day range
      call({ at: daysAgo(6, -1), cost: 10 }), // and the last one before it
      call({ at: new Date(), cost: 2 }),
    ]);
    const daily = await dailySpend(7);
    expect(daily.map((d) => d.total)).toEqual([1, 0, 0, 0, 0, 0, 2]);
    expect((await spendSummary(7)).cost).toBeCloseTo(3);
    expect((await byModel(7)).reduce((a, m) => a + m.cost, 0)).toBeCloseTo(3);
    expect((await topUsers(7))[0]!.cost).toBeCloseTo(3);
  });

  it('are compared up to this time of day, so today is not held against a full one', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-24T07:55:00Z') });
    const at = (time: string, cost: number) => call({ at: new Date(`${time}:00Z`), cost });
    await insertUsageRows(pool(), [at('2026-12-24T07:50', 2), at('2026-12-17T07:50', 3), at('2026-12-17T08:00', 50)]);
    expect(await spendSummary(7)).toMatchObject({ cost: 2, prevCost: 3 });
  });

  it('counts what a deleted account cost apart from the people who are still there', async () => {
    await insertUsageRows(pool(), ['u1', 'u2', 'deleted'].map((uid) => call({ uid, cost: 2 })));
    expect(await spendSummary(7)).toMatchObject({ cost: 6, systemCost: 2, activeUsers: 2 });
  });

  it('come out right in a database whose own clock changes between summer and winter', async () => {
    await closePool();
    process.env.PGOPTIONS = '-c TimeZone=America/Los_Angeles';
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      for (const now of ['2027-03-20T12:00:00Z', '2026-11-20T03:00:00Z']) {
        vi.setSystemTime(now);
        expect(await query('show timezone')).toEqual([{ TimeZone: 'America/Los_Angeles' }]);
        await query('truncate usage_events');
        await insertUsageRows(pool(), [call({ at: new Date(), cost: 6.5 })]);
        const daily = await dailySpend(30);
        const expected = Array.from({ length: 30 }, (_, i) => new Date(Date.parse(`${now.slice(0, 10)}T00:00:00Z`) - (29 - i) * 86_400_000).toISOString().slice(0, 10));
        expect(daily.map((d) => d.day)).toEqual(expected);
        expect(daily.at(-1)!.total).toBe(6.5);
        expect((await dailyLatency(30)).map((d) => d.day)).toEqual(expected);
      }
    } finally {
      await closePool(); // the next test connects without it
    }
  });
});

describe('the demo’s usage', () => {
  it('has nothing from later today, and no rush of it in the hour before', () => {
    const now = Date.parse('2026-12-24T09:00:00Z');
    const rows = generateUsage([{ uid: 'u1', weight: 5, joined: 89, premiumShare: 0 }], rng(1), { now });
    const guides = rows.filter((r) => r.operation === 'place_details').map((r) => now - r.at.getTime());
    const hourBefore = (day: number) => guides.filter((ago) => ago >= day * 86_400_000 && ago < day * 86_400_000 + 3_600_000).length;
    expect(Math.min(...guides)).toBeGreaterThanOrEqual(0);
    const usual = [1, 2, 3, 4, 5, 6, 7].map(hourBefore);
    expect(Math.max(...usual)).toBeGreaterThan(0);
    expect(hourBefore(0)).toBeLessThanOrEqual(Math.max(...usual) + 1);
  });
});

describe('ElevenLabs credits', () => {
  const day = (d: Date) => d.toISOString().slice(0, 10);

  it('follows the plan’s month, also past the end of short ones', () => {
    const period = (resetDay: number, now: string) => Object.values(creditPeriod(resetDay, new Date(now))).map(day);
    expect(period(9, '2026-12-24T12:00:00Z')).toEqual(['2026-12-09', '2027-01-09']);
    expect(period(9, '2027-01-03T12:00:00Z')).toEqual(['2026-12-09', '2027-01-09']);
    expect(period(31, '2026-06-15T00:00:00Z')).toEqual(['2026-05-31', '2026-06-30']);
    expect(period(31, '2027-03-01T00:00:00Z')).toEqual(['2027-02-28', '2027-03-31']);
    expect(period(1, '2026-12-01T00:00:00Z')).toEqual(['2026-12-01', '2027-01-01']);
  });
  it('guesses the end of the month only once there is something to go on', () => {
    const month = { since: new Date('2026-12-01T00:00:00Z'), until: new Date('2026-12-31T00:00:00Z') };
    expect(onPaceFor({ credits: 500, ...month }, new Date('2026-12-02T12:00:00Z'))).toBeNull();
    expect(onPaceFor({ credits: 500, ...month }, new Date('2026-12-11T00:00:00Z'))).toBe(1500);
  });
  it('uses what ElevenLabs says it charged, and counts characters where it didn’t', async () => {
    const narration = (requestId: string, characters: number) => call({ requestId, provider: 'elevenlabs', model: 'eleven_multilingual_v2', operation: 'tts', characters, at: new Date() });
    await insertUsageRows(pool(), [narration('r1', 1000), narration('r2', 800), call({ provider: 'openai', operation: 'tts', characters: 5000 })]);
    await insertTraces(pool(), [trace('t1', { requestId: 'r1', cache: 'miss', spans: [span('a', 'tts', { 'wg.tts.credits': 500 })] }), trace('t2', { requestId: 'r2', cache: 'miss', spans: [span('b', 'tts', {})] })]);
    // This plan pays half a credit per character, so the other 800 most likely cost 400.
    expect(await elevenLabsCredits({ monthly: 100_000, resetDay: 1 })).toMatchObject({ credits: 900, narrations: 2, counted: 1, limit: 100_000 });
    // Until ElevenLabs has said so once, it's a credit per character.
    await query(`update trace_spans set attributes = '{}'`);
    expect(await elevenLabsCredits(null)).toMatchObject({ credits: 1800, counted: 0, limit: null });
  });
});

describe('spending limits', () => {
  const answer = { date: '2026-12-24', ai: { day: { spentUsd: 4, limitUsd: 20 }, month: { spentUsd: 90, limitUsd: 200 } }, google: { day: { spentUsd: 0, limitUsd: 20 }, month: { spentUsd: 10, limitUsd: 200 } } };
  // The answer is kept for 30 seconds, so each case asks at another time.
  let clock = 0;
  const ask = () => spendingLimits((clock += 120_000));
  const backend = (reply: () => Response | Promise<Response>) => {
    Object.assign(process.env, { WORLD_GUIDE_ADMIN_API_URL: 'https://fn.example/adminApi', WORLD_GUIDE_ADMIN_API_KEY: 'k' });
    const fetched = vi.fn(async () => reply());
    vi.stubGlobal('fetch', fetched);
    return fetched;
  };

  it('reads the backend’s answer, and nothing that only looks like one', () => {
    expect(parseLimits(answer)?.ai).toEqual({ day: { spent: 4, limit: 20 }, month: { spent: 90, limit: 200 } });
    for (const bad of [null, 'x', {}, { ...answer, google: null }, { ...answer, ai: { day: { spentUsd: '4', limitUsd: 20 }, month: answer.ai.month } }, { ...answer, ai: { day: { spentUsd: -1, limitUsd: 20 }, month: answer.ai.month } }]) {
      expect(parseLimits(bad)).toBeNull();
    }
    expect([15.9, 16, 20, 25].map((spent) => limitState({ spent, limit: 20 }))).toEqual(['fine', 'near', 'reached', 'reached']);
  });

  it('asks the backend at most every 30 seconds', async () => {
    const fetched = backend(() => Response.json(answer));
    const at = (clock += 120_000);
    expect(await spendingLimits(at)).toMatchObject({ kind: 'known', google: { month: { spent: 10, limit: 200 } } });
    await Promise.all([spendingLimits(at + 1000), spendingLimits(at + 29_000)]);
    expect(fetched).toHaveBeenCalledTimes(1);
    await spendingLimits(at + 31_000);
    expect(fetched).toHaveBeenCalledTimes(2);
  });

  it('never breaks the page: says what is wrong instead', async () => {
    expect(await ask()).toEqual({ kind: 'none' });
    backend(() => new Response('{}', { status: 404 }));
    expect(await ask()).toEqual({ kind: 'missing' });
    backend(() => new Response('no', { status: 500 }));
    expect(await ask()).toEqual({ kind: 'unreachable' });
    backend(() => Response.json({ hello: 1 }));
    expect(await ask()).toEqual({ kind: 'unreachable' });
    backend(() => Promise.reject(new TypeError('fetch failed')));
    expect(await ask()).toEqual({ kind: 'unreachable' });
  });

  it('works its own limits out in the demo, and never asks the real backend there', async () => {
    await setSetting('demo_data', true);
    const fetched = backend(() => Response.json(answer));
    await insertUsageRows(pool(), [call({ at: new Date(), cost: 3 }), call({ at: new Date(), provider: 'google', operation: 'nearby', cost: 1.5 })]);
    expect(await ask()).toEqual({
      kind: 'known',
      ai: { day: { spent: 3, limit: DEMO_LIMITS.ai.day }, month: { spent: 3, limit: DEMO_LIMITS.ai.month } },
      google: { day: { spent: 1.5, limit: DEMO_LIMITS.google.day }, month: { spent: 1.5, limit: DEMO_LIMITS.google.month } },
    });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('leaves Google’s free calls out in the demo, each kind for itself', async () => {
    await setSetting('demo_data', true);
    const google = (model: string, requests: number, cost: number) => call({ at: new Date(), provider: 'google', model, requests, cost });
    await insertUsageRows(pool(), [google('places-details-enterprise', 999, 19.98), google('places-details-enterprise', 3, 0.06), google('places-nearby-pro', 5000, 160), google('routes-essentials', 10_001, 50.005)]);
    // Two of the three look-ups past 1,000, and the one route past 10,000.
    expect(await ask()).toMatchObject({ google: { month: { spent: expect.closeTo(0.045, 6) } }, ai: { month: { spent: 0 } } });
  });

  it('remembers the last warning, and skips notes it can’t read', async () => {
    const note = (id: string, at: string, details: Record<string, unknown>) => ({ id, occurredAt: at, action: 'budget.warning', actorType: 'system', details });
    await insertAppAudit(pool(), [
      note('a', '2026-12-01T00:00:00Z', { purse: 'google', period: 'day', percent: 80 }), note('b', '2026-12-05T00:00:00Z', { purse: 'ai', period: 'month', percent: 80 }), note('c', '2026-12-06T00:00:00Z', { percent: 'most' }),
    ] as never);
    expect(await lastLimitNote()).toMatchObject({ purse: 'ai', period: 'month', percent: 80 });
  });
});

describe('connections', () => {
  const all = async () => {
    const { groups, found } = await connections((_, load) => load());
    return { found, of: (id: string): ConnectionRow => groups.flatMap((g) => g.items).find((c) => c.id === id)! };
  };

  it('names each one once, and never prints more than the name of a setting', () => {
    const items = CONNECTION_GROUPS.flatMap((g) => g.items);
    expect(new Set(items.map((c) => c.id)).size).toBe(items.length);
    for (const { key } of items) if (key) expect(key).toMatch(/^([A-Za-z_]+(, [A-Za-z_]+)*|SCIM token, made in Settings)$/);
  });

  it('is quiet about services nobody has called yet', async () => {
    const { of, found } = await all();
    expect(found).toEqual([]);
    expect(['anthropic', 'backend', 'admin-api', 'entra', 'mapkit', 'revenuecat', 'postgres'].map((id) => of(id).health.state)).toEqual(['idle', 'idle', 'idle', 'idle', 'unmeasured', 'off', 'ok']);
  });

  it('works out health and cost from real calls', async () => {
    await insertUsageRows(pool(), [
      call({ cost: 1, requests: 1 }), call({ model: 'web-search', operation: 'event_discovery', cost: 0.5, requests: 5 }),
      call({ provider: 'google', model: 'places-nearby-pro', cost: 0.3, requests: 1 }), call({ provider: 'google', model: 'routes-essentials', cost: 0.1, requests: 2 }), call({ provider: 'new_service', model: 'x', cost: 0.2 }),
    ]);
    const http = (id: string, host: string, failed = false) => span(id, 'tts', { 'server.address': host }, { status: failed ? 'error' : 'ok' });
    await insertTraces(pool(), Array.from({ length: 10 }, (_, i) => trace(`t${i}`, {
      status: i === 9 ? 'error' : 'ok',
      spans: [http(`a${i}`, 'api.anthropic.com'), http(`e${i}`, 'api.elevenlabs.io', i < 3), http(`n${i}`, 'api.unknown.example'), span(`s${i}`, 'auth', { 'wg.app_check': i < 9 ? 'valid' : 'missing' })],
    })));
    // The minute before the last 7 days, as Performance counts them.
    await insertTraces(pool(), [trace('before', { occurredAt: new Date(windows(7).start.getTime() - 60_000).toISOString(), status: 'error', spans: [http('b', 'api.anthropic.com', true)] })]);
    const { of, found } = await all();
    expect(of('anthropic').health).toMatchObject({ state: 'ok', calls: 11, cost: 1, recent: 10, recentErrors: 0 });
    expect(of('elevenlabs').health).toMatchObject({ state: 'failing', recent: 10, recentErrors: 3 });
    // What has a row of its own doesn't count twice.
    expect(of('web-search').health).toMatchObject({ calls: 5, cost: 0.5 });
    expect(of('google-routes').health).toMatchObject({ calls: 2, cost: 0.1 });
    expect(of('google-places').health).toMatchObject({ calls: 1, cost: 0.3 });
    expect(of('backend').health).toMatchObject({ state: 'ok', calls: 11, recent: 10, recentErrors: 1 });
    expect(of('app-check').health).toMatchObject({ state: 'ok', note: '90% of this week’s came from the app' });
    // Nothing that is called stays hidden, even if nobody has described it.
    expect(found.map((c) => [c.name, c.health.calls])).toEqual([['New service', 1], ['api.unknown.example', 10]]);
  });

  it('turns App Check red when no request had it all week, because the backend answers those too', async () => {
    const asked = (id: string, day: number, result: string) => trace(id, { occurredAt: minutesAgo(day * 1440).toISOString(), spans: [span(`s-${id}`, 'auth', { 'wg.app_check': result })] });
    await insertTraces(pool(), [asked('old', 20, 'valid')]);
    expect((await all()).of('app-check').health).toMatchObject({ state: 'ok', note: undefined }); // nobody used the app
    await insertTraces(pool(), [asked('a', 1, 'missing'), asked('b', 0, 'invalid')]);
    expect((await all()).of('app-check').health).toMatchObject({ state: 'failing', note: expect.stringMatching(/^No request had it this week/) });
    await insertTraces(pool(), [asked('c', 0, 'valid')]);
    expect((await all()).of('app-check').health).toMatchObject({ state: 'ok', note: '33.3% of this week’s came from the app' });
  });

  it('turns the admin API red after a failed sync, but not for a stream the backend doesn’t have yet', async () => {
    const stream = (name: string, ok: string | null, error: string | null) =>
      query(`insert into sync_state (stream, last_run_at, last_ok_at, last_error) values ($1, now(), $2, $3) on conflict (stream) do update set last_run_at = excluded.last_run_at, last_ok_at = excluded.last_ok_at, last_error = excluded.last_error`, [name, ok, error]);
    await stream('usage', new Date().toISOString(), null);
    await stream('hot', null, 'Not in the deployed World Guide backend yet.');
    expect((await all()).of('admin-api').health.state).toBe('ok');
    await stream('users', minutesAgo(90).toISOString(), 'World Guide API GET /users failed: 500');
    expect((await all()).of('admin-api').health.state).toBe('failing');
  });

  it('doesn’t call something working that has long been quiet', async () => {
    const long = minutesAgo(40 * 1440);
    await query(`insert into sync_state (stream, last_run_at, last_ok_at) values ('usage', $1, $1)`, [long]);
    await recordAudit({ actorType: 'admin', action: 'auth.login', details: { method: 'entra_oidc' }, occurredAt: long });
    const { id } = await createToken('scim', 'Entra', null);
    await query('update api_tokens set last_used_at = $2 where id = $1', [id, long]);
    const quiet = await all();
    expect(quiet.of('admin-api').health).toMatchObject({ state: 'failing', note: expect.stringMatching(/^No sync since /) });
    expect(['entra', 'entra-scim'].map((c) => quiet.of(c).health.state)).toEqual(['idle', 'idle']);

    await query('update sync_state set last_run_at = now(), last_ok_at = now()');
    await recordAudit({ actorType: 'admin', action: 'auth.login', details: { method: 'entra_oidc' } });
    await query('update api_tokens set last_used_at = now()');
    const busy = await all();
    expect(['admin-api', 'entra', 'entra-scim'].map((c) => busy.of(c).health.state)).toEqual(['ok', 'ok', 'ok']);
    expect(busy.of('entra').health.calls).toBe(1); // of the last 30 days
  });
});

describe('settings', () => {
  it('keeps one value per name, and forgets it on null', async () => {
    await setSetting('elevenlabs_credits', { monthly: 1, resetDay: 1 });
    await setSetting('elevenlabs_credits', { monthly: 2, resetDay: 9 });
    expect(await getSetting('elevenlabs_credits')).toEqual({ monthly: 2, resetDay: 9 });
    await setSetting('elevenlabs_credits', null);
    expect(await getSetting('elevenlabs_credits')).toBeNull();
  });
});
