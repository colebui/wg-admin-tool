import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { readFile } from 'node:fs/promises';
import { changeData, closePool, pool, query, one } from '@/lib/db';
import { WorldGuideApi, syncWorldGuide, insertTraces, describeSync, parseRecurrence, webUrl, milestonesOf, NOT_DEPLOYED, STREAMS, type ApiTrace, type Stream } from '@/lib/worldguide';
import { dailySpend, spendSummary } from '@/lib/spend';
import { setSetting } from '@/lib/settings';
import fixture from './fixtures/traces.json';

beforeAll(resetDb);
afterAll(closePool);

/** Days before today, as YYYY-MM-DD. Fixed dates would one day be old enough to be forgotten by the sync. */
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const morning = (ago: number) => `${day(ago)}T06:00:00.000Z`;

const ev = (id: string, uid: string, cost: number, at = '2026-12-01T10:00:00.000Z') => ({
  id, uid, occurredAt: at, provider: 'openai', model: 'gpt-4o', operation: 'place_content', inputTokens: 3000,
  cachedInputTokens: 1000, outputTokens: 900, characters: 0, requests: 1, costUsd: cost, priceVersion: '2026-12-03',
  requestId: `r-${id}`, placeId: 'ChIJx', tier: 'standard',
});

/** A fake adminApi that pages through fixed data, two rows per page. Streams it isn't given answer 404. */
function fakeApi(data: { users: unknown[]; usage: unknown[]; audit: unknown[] } & Partial<Record<Stream, unknown[]>>) {
  const calls: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer k');
    if (init?.method === 'POST') {
      bodies.push(JSON.parse(String(init.body)));
      return Response.json({ ok: true, previousUsedDays: ['2026-11-30'] });
    }
    const [stream, def] = Object.entries(STREAMS).find(([, d]) => url.pathname === `/adminApi${d.path}`)! as [Stream, (typeof STREAMS)[Stream]];
    const all = data[stream];
    if (!all) return new Response('{"error":"not_found"}', { status: 404 });
    // Days are paged by date, like the real one: the cursor is the last day already read.
    const cursor = url.searchParams.get('cursor');
    const from = stream === 'alerts' ? all.findIndex((d) => (d as { day: string }).day > (cursor ?? '')) : Number(cursor ?? 0);
    const start = from < 0 ? all.length : from;
    const rows = all.slice(start, start + 2);
    const more = start + 2 < all.length;
    const next = !more ? null : stream === 'alerts' ? (rows.at(-1) as { day: string }).day : String(start + 2);
    return Response.json({ [def.rows]: rows, nextCursor: next });
  }) as typeof fetch;
  return { api: new WorldGuideApi('https://fn.example/adminApi', 'k', fetchImpl), fetch: fetchImpl, calls, bodies, data };
}

describe('World Guide sync', () => {
  it('pulls every page of users, usage and audit, idempotently', async () => {
    const f = fakeApi({
      users: [
        { uid: 'u1', email: 'one@x.com', displayName: 'One', providers: ['apple.com'], isAnonymous: false, plan: 'free', usedDays: ['2026-11-30'], createdAt: '2026-11-01T00:00:00Z' },
        { uid: 'u2', isAnonymous: true, plan: 'free', usedDays: [] },
        { uid: 'u3', email: 'three@x.com', plan: 'subscriber', tokens: { plan: 'pro', used: 312.5, limit: 800, extra: 40, resetsAt: '2026-12-14T09:00:00Z' } },
      ],
      usage: [ev('e1', 'u1', 0.02), ev('e2', 'u1', 0.03), ev('e3', 'u2', 0.01)],
      audit: [],
      traces: [],
    });
    const r = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(r).toEqual({ users: 3, usage: 3, audit: 0, traces: 0 });
    const again = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(again.usage).toBe(0); // resumes from the stored cursor; rows are deduped by id anyway
    expect(await one('select count(*)::int as n from usage_events')).toEqual({ n: 3 });
    expect(await query(`select uid, plan, used_days, tokens_used::float8 as used, tokens_limit::float8 as most, tokens_extra::float8 as extra, tokens_resets_at as over from app_users order by uid`)).toEqual([
      { uid: 'u1', plan: 'free', used_days: ['2026-11-30'], used: null, most: null, extra: null, over: null }, { uid: 'u2', plan: 'free', used_days: [], used: null, most: null, extra: null, over: null },
      { uid: 'u3', plan: 'pro', used_days: [], used: 312.5, most: 800, extra: 40, over: new Date('2026-12-14T09:00:00Z') },
    ]);
  });

  it('stores Claude usage and counts it as Anthropic spend', async () => {
    await query(`delete from sync_state where stream = 'usage'`); // the fake API's cursor is a row index
    const claude = { ...ev('claude-1', 'u1', 0.0125, new Date().toISOString()), provider: 'anthropic', model: 'claude-sonnet-5-6' };
    await syncWorldGuide(fakeApi({ users: [], usage: [claude], audit: [], traces: [] }).api, { actorType: 'system', actorName: 'test' });
    const today = (await dailySpend(7, 'u1')).at(-1)!;
    expect(today.anthropic).toBeCloseTo(0.0125);
    expect(today.total).toBeCloseTo(0.0125);
    await query(`delete from usage_events where id = 'claude-1'`);
  });

  it('accepts a provider it has never heard of, and counts it as Other', async () => {
    await query(`delete from sync_state where stream = 'usage'`);
    const at = new Date().toISOString();
    const rows = [
      { ...ev('new-1', 'u1', 0.5, at), provider: 'brand_new_service', model: 'search-v1', operation: 'venue_lookup' },
      { ...ev('new-2', 'u1', 0.25, at), provider: '' }, // nothing to show, but it still cost money
    ];
    const r = await syncWorldGuide(fakeApi({ users: [], usage: rows, audit: [], traces: [] }).api, { actorType: 'system', actorName: 'test' });
    expect(r).toMatchObject({ usage: 2 });
    expect(r.error).toBeUndefined();
    const today = (await dailySpend(7, 'u1')).at(-1)!;
    expect(today.other).toBeCloseTo(0.75);
    expect(today.total).toBeCloseTo(0.75);
    expect(await one(`select provider from usage_events where id = 'new-2'`)).toEqual({ provider: 'unknown' });
    await query(`delete from usage_events where id like 'new-%'`);
  });

  it('counts what scheduled jobs spend, without counting them as a user', async () => {
    await query(`delete from sync_state where stream = 'usage'`);
    const at = new Date().toISOString();
    const rows = [
      ev('job-1', 'u1', 0.02, at),
      { ...ev('job-2', 'system', 0.1, at), provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'event_discovery' },
    ];
    await syncWorldGuide(fakeApi({ users: [], usage: rows, audit: [], traces: [] }).api, { actorType: 'system', actorName: 'test' });
    const s = await spendSummary(7);
    expect(s.cost).toBeCloseTo(0.12);
    expect(s.systemCost).toBeCloseTo(0.1);
    expect(s.activeUsers).toBe(1);
    await query(`delete from usage_events where id like 'job-%'`);
  });

  it('mirrors account.delete by anonymising the user locally', async () => {
    const f = fakeApi({
      users: [],
      usage: [],
      audit: [{ id: 'a1', occurredAt: '2026-12-02T00:00:00Z', action: 'account.delete', actor: { type: 'user', id: 'u1' }, targetUid: 'u1', source: 'app', details: { listsDeleted: 1 } }],
    });
    await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(await one(`select count(*)::int as n from usage_events where uid = 'u1'`)).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from usage_events where uid = 'deleted' and anonymized_at is not null`)).toEqual({ n: 2 });
    expect(await one(`select email, display_name, auth_deleted from app_users where uid = 'u1'`)).toEqual({ email: null, display_name: null, auth_deleted: true });
  });

  it('records failures in sync_state and the audit log', async () => {
    const broken = new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch);
    const r = await syncWorldGuide(broken, { actorType: 'system', actorName: 'test' });
    expect(r.error).toMatch(/401/);
    const last = await one<{ action: string; outcome: string }>('select action, outcome from audit_log order by id desc limit 1');
    expect(last).toEqual({ action: 'sync.run', outcome: 'failure' });
  });

  it('pulls OpenTelemetry traces with their spans, idempotently', async () => {
    const traces = fixture.events.map((t) => ({ ...t, occurredAt: morning(1) }));
    const f = fakeApi({ users: [], usage: [], audit: [], traces });
    const r = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(r.error).toBeUndefined();
    expect(r.traces).toBe(3);
    const miss = traces.find((t) => t.cache === 'miss')!;
    expect(await one(`select status, status_code, cache, request_id, span_count, error_count from traces where trace_id = $1`, [miss.id])).toEqual({
      status: 'error', status_code: 500, cache: 'miss', request_id: miss.requestId, span_count: miss.spans.length, error_count: miss.errorCount,
    });
    expect(await one(`select count(*)::int as n from trace_spans where trace_id = $1`, [miss.id])).toEqual({ n: miss.spans.length });
    const llm = await one<{ step: string; depth: number; status: string; model: string }>(
      `select step, depth, status, attributes->>'gen_ai.request.model' as model from trace_spans where trace_id = $1 and step = 'llm'`, [miss.id]);
    expect(llm).toEqual({ step: 'llm', depth: 1, status: 'error', model: 'gpt-4o' });

    const again = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(again.traces).toBe(0);
    expect(await one('select count(*)::int as n from traces')).toEqual({ n: 3 });
  });

  it('anonymises traces when the user deletes their account', async () => {
    const uid = fixture.events[0]!.uid!;
    const f = fakeApi({
      users: [], usage: [], traces: [],
      audit: [{ id: 'a-del-2', occurredAt: morning(0), action: 'account.delete', actor: { type: 'user', id: uid }, targetUid: uid, source: 'app', details: {} }],
    });
    await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(await one(`select count(*)::int as n from traces where uid = $1`, [uid])).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from trace_spans where attributes->>'user.id' = $1`, [uid])).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from traces where uid = 'deleted' and anonymized_at is not null`)).toEqual({ n: 2 });
  });

  it('treats a backend without /traces as not deployed yet, not as a failed sync', async () => {
    await query(`delete from sync_state where stream = 'traces'`);
    const f = fakeApi({ users: [], usage: [], audit: [] }); // no traces stream: 404
    const r = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(r.error).toBeUndefined();
    expect(await one(`select last_error from sync_state where stream = 'traces'`)).toEqual({ last_error: NOT_DEPLOYED });
  });

  it('sends reset-trial with the acting admin', async () => {
    const f = fakeApi({ users: [], usage: [], audit: [] });
    const res = await f.api.resetTrial('u 1', { id: 'admin-1', email: null }, 'ticket 42');
    expect(res.previousUsedDays).toEqual(['2026-11-30']);
    expect(f.calls.at(-1)).toBe('POST /adminApi/users/u%201/reset-trial');
  });

  it('says what the backend refused without naming the person, because the audit log keeps it', async () => {
    const actor = { id: 'admin-1', email: null };
    const refusing = new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => new Response('{"error":"internal"}', { status: 500 })) as unknown as typeof fetch);
    await expect(refusing.resetTrial('uid-of-someone', actor)).rejects.toThrow('World Guide API POST /users/{uid}/reset-trial failed: 500 {"error":"internal"}');
    await expect(refusing.setEventHidden('ev1', true, actor)).rejects.toThrow('World Guide API POST /local-events/{id}/hide failed: 500');
    const silent = new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => { throw new Error('fetch failed'); }) as unknown as typeof fetch);
    await expect(silent.resetTrial('uid-of-someone', actor)).rejects.toThrow('World Guide API POST /users/{uid}/reset-trial got no answer: fetch failed');
  });

  it('hides an event with the acting admin and the reason', async () => {
    const f = fakeApi({ users: [], usage: [], audit: [] });
    await f.api.setEventHidden('ev/1', true, { id: 'admin-1', email: 'a@x.example' }, 'closed down');
    expect(f.calls.at(-1)).toBe('POST /adminApi/local-events/ev%2F1/hide');
    expect(f.bodies.at(-1)).toEqual({ actor: { id: 'admin-1', email: 'a@x.example' }, hidden: true, reason: 'closed down' });
  });
});

const hot = (id: string, score: number, patch: Record<string, unknown> = {}) => ({
  id, placeId: `ChIJ${id}`, name: `Place ${id}`, city: 'Austin', score, level: 'hot', trend: { weekPct: 40, monthPct: null },
  reasons: ['More people are reading about it'], signals: [{ source: 'wikipedia', label: 'Article views', value: '2,100 a day' }],
  computedAt: morning(4), firstSeenAt: morning(23), ...patch,
});
const localEvent = (id: string, patch: Record<string, unknown> = {}) => ({
  id, placeId: null, placeName: 'The Copper Heron', city: 'Austin', title: 'Karaoke night', category: 'karaoke',
  recurrence: { kind: 'weekly', weekday: 4, startTime: '21:00', endTime: null }, timeZone: 'America/Chicago', source: 'web',
  sourceUrl: 'https://copper-heron.example/events', confidence: 0.8, lastVerifiedAt: morning(4), expiresAt: null, hidden: false, ...patch,
});
const alertDay = (on: string, usersOn: number, patch: Record<string, unknown> = {}) => ({
  day: on, updatedAt: `${on}T20:00:00.000Z`, usersOn, sessions: usersOn, minutesOn: usersOn * 30, muted: 0,
  sent: { favorite: 2, popular: 1, hot: 0, event: 0 }, opened: { favorite: 1, popular: 0, hot: 0, event: 0 }, ended: { user: 1, timer: 0 },
  settings: { distance: { near: 1, medium: 0, far: 0 }, frequency: { few: 0, balanced: 1, many: 0 }, quietHours: { on: 1, off: 0 }, autoOff: { h1: 0, h2: 1, h4: 0, h8: 0, never: 0 }, sources: { favorite: 1, popular: 1, hot: 0, event: 0 } }, ...patch,
});
/** The backend dates what comes in today at midnight, which is still ahead. */
const tonight = (ago: number) => `${day(ago - 1)}T00:00:00.000Z`;
const step = (n: number, patch: Record<string, unknown> = {}) => ({ n, at: (n - 1) * 5, visit: 1, day: 0, used: 0, screen: 'map', step: 'map.moved', detail: null, ...patch });
const report = (id: string, journey: string, startedAgo: number, steps: unknown[], patch: Record<string, unknown> = {}) =>
  ({ id, occurredAt: tonight(0), release: '2.3', journey, began: 'new', startedOn: day(startedAgo), steps, ...patch });
const system = { actorType: 'system', actorName: 'test' } as const;
const none = { users: [], usage: [], audit: [], traces: [] };

describe('Discover and speed streams', () => {
  beforeAll(resetDb);

  it('replaces trending places on every sync, and keeps one score per day', async () => {
    const first = await syncWorldGuide(fakeApi({ ...none, hot: [hot('a', 82), hot('b', 61), hot('c', 44)] }).api, system);
    expect(first).toEqual({ users: 0, usage: 0, audit: 0, traces: 0, hot: 3 });
    const next = [hot('a', 70, { computedAt: morning(3) }), hot('c', 50)];
    await syncWorldGuide(fakeApi({ ...none, hot: next }).api, system);
    expect(await query('select id, score from hot_places order by score desc')).toEqual([{ id: 'a', score: 70 }, { id: 'c', score: 50 }]);
    expect(await query(`select day::text, score from hot_place_days where id = 'a' order by day`)).toEqual([{ day: day(4), score: 82 }, { day: day(3), score: 70 }]);
    expect(await one(`select rows_total from sync_state where stream = 'hot'`)).toEqual({ rows_total: 2 });
  });

  it('never empties a list because of a cut-off read or an answer in another shape', async () => {
    const many = [hot('a', 70), hot('c', 50), hot('d', 48), hot('e', 47)];
    await syncWorldGuide(fakeApi({ ...none, hot: many }).api, system, { maxPages: 1 }); // reads a and c only
    await syncWorldGuide(fakeApi({ ...none, hot: many }).api, system);
    await syncWorldGuide(fakeApi({ ...none, hot: many }).api, system, { maxPages: 1 });
    expect(await one('select count(*)::int as n from hot_places')).toEqual({ n: 4 });
    const odd = new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => Response.json({ results: [] })) as unknown as typeof fetch);
    expect((await syncWorldGuide(odd, system)).error).toMatch(/sent no "places" list/);
    expect(await one('select count(*)::int as n from hot_places')).toEqual({ n: 4 });
  });

  it('has the batches of guides that the backend has', async () => {
    const batch = (id: string, guides: number) => ({ id, startedAt: morning(3), endedAt: morning(2), guides, leftOut: 1, failed: 0, costUsd: guides / 10, model: 'claude-sonnet-5-6', promptVersion: '4.4.1', cities: [{ city: 'Lisbon, Portugal', guides }] });
    expect(await syncWorldGuide(fakeApi({ ...none, batches: [batch('a', 100), batch('b', 20), batch('c', 5)] }).api, system)).toMatchObject({ batches: 3 });
    // One was sent again with more in it, and one was taken away.
    await syncWorldGuide(fakeApi({ ...none, batches: [batch('a', 140), batch('c', 5)] }).api, system);
    expect(await query('select id, guides, cost_usd, cities from guide_batches order by id')).toEqual([
      { id: 'a', guides: 140, cost_usd: 14, cities: [{ city: 'Lisbon, Portugal', guides: 140 }] }, { id: 'c', guides: 5, cost_usd: 0.5, cities: [{ city: 'Lisbon, Portugal', guides: 5 }] },
    ]);
  });

  it('skips rows it cannot show, and clamps what it can', async () => {
    const r = await syncWorldGuide(fakeApi({ ...none, hot: [hot('x', 400, { level: 'a_new_level', signals: [{ label: 'No value' }] }), hot('y', 60, { name: ' ' })] }).api, system);
    expect(r).toMatchObject({ hot: 1 });
    expect(await query('select id, score, level, signals from hot_places')).toEqual([{ id: 'x', score: 100, level: 'a_new_level', signals: [] }]);
  });

  it('mirrors local events, and only keeps web links', async () => {
    await syncWorldGuide(fakeApi({ ...none, events: [
      localEvent('e1'),
      localEvent('e2', { sourceUrl: 'javascript:alert(1)', recurrence: { kind: 'once', date: '2026-12-31', startTime: '25:00' } }),
      localEvent('e3', { recurrence: { kind: 'monthly' } }),
    ] }).api, system);
    expect(await query('select id, source_url, recurrence from local_events order by id')).toEqual([
      { id: 'e1', source_url: 'https://copper-heron.example/events', recurrence: { kind: 'weekly', weekday: 4, startTime: '21:00', endTime: null } },
      { id: 'e2', source_url: null, recurrence: { kind: 'once', date: '2026-12-31', startTime: null, endTime: null } },
    ]);
    expect(webUrl('data:text/html,x')).toBeNull();
    expect(webUrl('https://user:pw@x.example')).toBeNull();
    expect(parseRecurrence({ kind: 'weekly', weekday: 7 })).toBeNull();
  });

  it('keeps the days when an event is off, and those for which a page lists it', () => {
    const night = (patch: Record<string, unknown>) => parseRecurrence({ kind: 'weekly', weekday: 4, startTime: '21:00', endTime: null, ...patch });
    const days = { notOn: ['2027-01-07'], listedOn: ['2026-12-31', '2027-01-14'] };
    expect(night(days)).toEqual({ ...night({}), ...days });
    expect(night({ notOn: ['2027-02-30', 'soon', 7], listedOn: 'daily' })).toEqual(night({}));
    const show = { kind: 'once', date: '2026-11-27', startTime: null, endTime: null, notOn: ['2026-11-27'] };
    expect(parseRecurrence(show)).toEqual(show);
  });

  it('keeps the last day and the open days of an event that runs for weeks', () => {
    const run = (patch: Record<string, unknown>) => parseRecurrence({ kind: 'once', date: '2026-11-27', lastDate: '2027-01-03', startTime: '10:00', endTime: '22:00', ...patch });
    const at = { startTime: '10:00', endTime: '22:00' };
    expect(run({})).toEqual({ kind: 'once', date: '2026-11-27', lastDate: '2027-01-03', ...at });
    expect(run({ weekdays: [6, 0, 5, 5, 9, 'x'] })).toEqual({ kind: 'once', date: '2026-11-27', lastDate: '2027-01-03', weekdays: [0, 5, 6], ...at });
    // Open every day, or nobody knows.
    expect([run({ weekdays: [0, 1, 2, 3, 4, 5, 6] }), run({ weekdays: [] }), run({ weekdays: 'daily' })]).toEqual([run({}), run({}), run({})]);
    // Without a last day after the first it is an event of one day.
    for (const lastDate of ['2026-11-27', '2026-11-01', '2027-02-30', null]) expect(run({ lastDate, weekdays: [5] })).toEqual({ kind: 'once', date: '2026-11-27', ...at });
  });

  it('re-reads the last days of alert totals, which keep growing', async () => {
    const f = fakeApi({ ...none, alerts: [alertDay('2026-12-18', 1), alertDay('2026-12-19', 2), alertDay('2026-12-20', 3)] });
    await syncWorldGuide(f.api, system);
    f.data.alerts = [alertDay('2026-12-18', 100), alertDay('2026-12-19', 2), alertDay('2026-12-20', 9), alertDay('2026-12-21', 4)];
    await syncWorldGuide(f.api, system);
    expect(f.calls.filter((c) => c.includes('/alert-stats')).at(-2)).toContain('cursor=2026-12-18'); // two days before the 20th
    // The 18th is settled, so it isn't read again. The 20th grew.
    expect(await query('select day::text, users_on from alert_days order by day')).toEqual([
      { day: '2026-12-18', users_on: 1 }, { day: '2026-12-19', users_on: 2 }, { day: '2026-12-20', users_on: 9 }, { day: '2026-12-21', users_on: 4 },
    ]);
  });

  it('stores job runs and app timings once', async () => {
    const jobs = [
      { id: 'run-1', job: 'hot_scores', occurredAt: morning(4), durationMs: 4000, ok: true, itemsRead: 100, itemsWritten: 12, costUsd: 0, error: null },
      { id: 'run-2', job: 'event_discovery', occurredAt: morning(3), durationMs: 9000, ok: false, error: 'timed out' },
    ];
    const timings = [{ id: 't1', occurredAt: morning(4), action: 'tap_to_first_words', durationMs: 800, release: '2.0.0', cache: 'hit', network: 'wifi' }, { id: 't2', action: 'x' }];
    const f = fakeApi({ ...none, jobs, timings });
    const r = await syncWorldGuide(f.api, system);
    expect(r).toMatchObject({ jobs: 2, timings: 1 });
    expect(describeSync(r)).toBe('Synced 2 background jobs, 1 app speed');
    const again = await syncWorldGuide(f.api, system);
    expect(again).toMatchObject({ jobs: 0, timings: 0 });
    expect(describeSync(again)).toBe('Nothing new since the last sync');
    // This one is on screen with privacy mode on or off.
    expect(describeSync({ users: 2, error: 'World Guide API GET /audit failed: 500 documents/users/D8KirXquy3lH1ort28DIUBwLgXar' })).toBe('Sync failed: World Guide API GET /audit failed: 500 documents/users/***gXar');
    expect(await query('select id, ok, error from job_runs order by id')).toEqual([{ id: 'run-1', ok: true, error: null }, { id: 'run-2', ok: false, error: 'timed out' }]);
  });

  it('stores every step in the app once, however often it comes', async () => {
    const first = report('r1', 'j1', 1, [step(1, { step: 'app.opened' }), step(2, { at: 5, step: 'setup.started', screen: 'setup_welcome' })]);
    const f = fakeApi({ ...none, journeys: [first, report('r2', 'j2', 0, [step(1, { used: null })])] });
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ journeys: 3 });
    // The phone got no answer and sent the second step again, with a third. In the meantime the app was updated.
    f.data.journeys!.push(report('r3', 'j1', 1, [step(2, { at: 5, step: 'setup.started', screen: 'setup_welcome' }), step(3, { at: 90_000, visit: 2, day: 1, used: 1, step: 'trial.day_started', detail: '2' })], { release: '2.4' }));
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ journeys: 1 });
    expect(await query('select id, began, started_on::text, release from journeys order by id')).toEqual([
      { id: 'j1', began: 'new', started_on: day(1), release: '2.4' }, { id: 'j2', began: 'new', started_on: day(0), release: '2.3' },
    ]);
    expect(await query(`select n, at_seconds, visit, day, used, screen, step, detail from journey_steps where journey = 'j1' order by n`)).toEqual([
      { n: 1, at_seconds: 0, visit: 1, day: 0, used: 0, screen: 'map', step: 'app.opened', detail: null },
      { n: 2, at_seconds: 5, visit: 1, day: 0, used: 0, screen: 'setup_welcome', step: 'setup.started', detail: null },
      { n: 3, at_seconds: 90_000, visit: 2, day: 1, used: 1, screen: 'map', step: 'trial.day_started', detail: '2' },
    ]);
    expect(await one(`select rows_total from sync_state where stream = 'journeys'`)).toEqual({ rows_total: 4 });
  });

  it('leaves out steps that make no sense, and keeps those the console has no name for', async () => {
    const odd = [step(0), step(4, { step: ' ' }), { n: 5 }, null, step(6, { step: 'kiosk.button_pressed', screen: 7, used: 'x' })] as unknown[];
    await syncWorldGuide(fakeApi({ ...none, journeys: [report('r4', 'j3', 2, odd), report('r5', 'j4', 2, [step(1)], { startedOn: 'yesterday' }), report('r6', 'j5', 2, 'none' as never)] }).api, system);
    expect(await query(`select n, used, screen, step from journey_steps where journey in ('j3', 'j4')`)).toEqual([{ n: 6, used: null, screen: null, step: 'kiosk.button_pressed' }]);
  });

  it('forgets all steps of someone who turned that off', async () => {
    const f = fakeApi({ ...none, journeys: [report('r7', 'j6', 3, [step(1), step(2)])] });
    await query(`delete from sync_state where stream = 'journeys'`); // the fake API's cursor is a row index
    await syncWorldGuide(f.api, system);
    f.data.journeys = [{ id: 'deleted_j6', occurredAt: tonight(0), journey: 'j6', deleted: true }];
    await syncWorldGuide(f.api, system);
    expect(await query(`select id from journeys where id = 'j6'`)).toEqual([]);
    expect(await query(`select n from journey_steps where journey = 'j6'`)).toEqual([]);
  });

  it('keeps updating the other streams when one fails, and stops when nothing answers', async () => {
    const f = fakeApi({ ...none, usage: [{ ...ev('bad', 'u1', 1), occurredAt: 'not a date' }], hot: [hot('z', 90)] });
    const r = await syncWorldGuide(f.api, system);
    expect(r.error).toBe('Row bad has no valid time');
    expect(r).toMatchObject({ hot: 1 });
    expect((await one<{ last_error: string | null }>(`select last_error from sync_state where stream = 'usage'`))!.last_error).toBeTruthy();
    expect((await one<{ last_error: string | null }>(`select last_error from sync_state where stream = 'hot'`))!.last_error).toBeNull();

    let calls = 0;
    const down = new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => { calls += 1; throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    expect((await syncWorldGuide(down, system)).error).toMatch(/got no answer/);
    expect(calls).toBe(1);
  });

  it('gives the streams after a slow one their turn', async () => {
    const f = fakeApi({ ...none, jobs: [{ id: 'after-slow', job: 'hot_scores', occurredAt: morning(1) }] });
    const slow = new WorldGuideApi('https://fn.example/adminApi', 'k', (async (input: string, init?: RequestInit) => {
      if (String(input).includes('/traces')) throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      return f.fetch(input, init);
    }) as unknown as typeof fetch);
    const r = await syncWorldGuide(slow, system);
    expect(r).toMatchObject({ jobs: 1 });
    expect(r.error).toMatch(/GET \/traces got no answer/);
  });

  it('counts what is stored, however often a stream is read again', async () => {
    const f = fakeApi({ ...none, users: [{ uid: 'u1' }, { uid: 'u2' }], alerts: [alertDay(day(2), 1), alertDay(day(1), 2)] });
    await syncWorldGuide(f.api, system);
    f.data.alerts = [alertDay(day(2), 1), alertDay(day(1), 2), alertDay(day(0), 3)];
    await syncWorldGuide(f.api, system);
    for (const stream of ['users', 'alerts', 'jobs', 'hot'] as const) {
      const [row] = await query(`select rows_total, (select count(*) from ${STREAMS[stream].table}) as stored from sync_state where stream = $1`, [stream]);
      expect(row!.rows_total, stream).toBe(row!.stored);
    }
  });

  it('changes the data version only when data changes', async () => {
    const version = async () => (await one<{ version: number }>('select version from data_version'))!.version;
    const before = await version();
    await query(`insert into rate_limits (key, window_start, hits) values ('x', now(), 1)`);
    expect(await version()).toBe(before);
    await query(`update hot_places set score = 91 where id = 'z'`);
    expect(await version()).toBeGreaterThan(before);
  });

  it('takes turns with someone who changes the same row, so neither is cancelled', async () => {
    let cleanUp: Promise<unknown> = Promise.resolve();
    await changeData(async (db) => {
      // What the sync does with a place that is gone: one statement, on a connection of its own.
      cleanUp = query(`delete from hot_places where id = 'z'`);
      await expect.poll(() => one(`select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like 'delete from hot_places%'`)).toEqual({ n: 1 });
      await db.query(`update hot_places set score = 50 where id = 'z'`);
    });
    await cleanUp;
    expect(await query(`select 1 from hot_places where id = 'z'`)).toEqual([]);
  });
});

describe('forgetting', () => {
  beforeAll(resetDb);
  const uid = 'uid-who-asked';
  const trace = (id: string, ago: number): ApiTrace => ({
    id, occurredAt: morning(ago), name: 'POST /streamPlaceContent', route: '/streamPlaceContent', status: 'ok', statusCode: 200, durationMs: 9000, uid, requestId: `r-${id}`, placeId: 'ChIJsecret',
    cache: 'miss', spans: [
      { spanId: 'r', name: 'root', depth: 0, step: 'request', startOffsetMs: 0, durationMs: 9000, attributes: { 'user.id': uid, 'http.response.status_code': 200 }, events: [{ name: 'wg.first_byte', offsetMs: 180, attributes: {} }] },
      { spanId: 'g', parentSpanId: 'r', name: 'GET places.googleapis.com', depth: 1, step: 'places', startOffsetMs: 200, durationMs: 90, status: 'error', statusMessage: 'No place ChIJsecret',
        attributes: { 'url.path': '/v1/places/ChIJsecret', 'server.address': 'places.googleapis.com', 'wg.place_id': 'ChIJsecret', 'wg.added_later': 'Lisbon' },
        events: [{ name: 'exception', offsetMs: 290, attributes: { 'exception.message': 'No place ChIJsecret' } }] },
    ],
  });
  const stored = (id: string) => one(
    `select t.uid, t.place_id, t.request_id, t.forgotten_at is not null as forgotten, t.duration_ms, t.first_words_ms,
            (select json_agg(json_build_object('a', s.attributes, 'e', s.events, 'm', s.status_message, 's', s.status) order by s.depth) from trace_spans s where s.trace_id = t.trace_id) as spans
       from traces t where t.trace_id = $1`, [id]);

  it('takes the person and the place out of traces after 30 days, and keeps the times', async () => {
    const f = fakeApi({ ...none, traces: [trace('old', 31), trace('new', 29)] });
    await syncWorldGuide(f.api, system);
    const old = await stored('old');
    expect(old).toEqual({
      uid: null, place_id: null, request_id: null, forgotten: true, duration_ms: 9000, first_words_ms: 180,
      spans: [
        { a: { 'http.response.status_code': 200 }, e: [{ name: 'wg.first_byte', offsetMs: 180, attributes: {} }], m: null, s: 'unset' },
        { a: { 'server.address': 'places.googleapis.com' }, e: [{ name: 'exception', offsetMs: 290, attributes: {} }], m: null, s: 'error' },
      ],
    });
    expect(JSON.stringify(old)).not.toMatch(/ChIJ|Lisbon|uid-who/);
    expect(await stored('new')).toMatchObject({ uid, place_id: 'ChIJsecret', request_id: 'r-new', forgotten: false });
    expect((await one<{ details: object }>(`select details from audit_log where action = 'sync.run' order by id desc limit 1`))!.details).toMatchObject({ tracesForgotten: 1 });
    // Not even when the backend sends it once more, or when it doesn't answer.
    await query(`delete from sync_state where stream = 'traces'`);
    await syncWorldGuide(f.api, system);
    expect(await stored('old')).toEqual(old);
    await query(`update traces set occurred_at = occurred_at - interval '2 days'`);
    await syncWorldGuide(new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch), system);
    expect(await stored('new')).toMatchObject({ uid: null, place_id: null, forgotten: true });
  });

  it('takes the place out of paid calls at the same age, and keeps what they cost whom', async () => {
    const f = fakeApi({ ...none, usage: [ev('old-call', 'u5', 0.5, morning(31)), ev('new-call', 'u5', 0.25, morning(29))] });
    await syncWorldGuide(f.api, system);
    const calls = () => query(`select id, uid, place_id, request_id, cost_usd from usage_events where uid = 'u5' order by cost_usd desc`);
    const forgotten = [
      { id: 'old-call', uid: 'u5', place_id: null, request_id: 'r-old-call', cost_usd: 0.5 },
      { id: 'new-call', uid: 'u5', place_id: 'ChIJx', request_id: 'r-new-call', cost_usd: 0.25 },
    ];
    expect(await calls()).toEqual(forgotten);
    await query(`delete from sync_state where stream = 'usage'`); // the backend sends both again
    await syncWorldGuide(f.api, system);
    expect(await calls()).toEqual(forgotten);
  });

  it('drops what phones measured after 90 days', async () => {
    const timing = (id: string, ago: number) => ({ id, occurredAt: morning(ago), action: 'tap_to_first_words', durationMs: 800 });
    await syncWorldGuide(fakeApi({ ...none, timings: [timing('old', 92), timing('new', 88)] }).api, system);
    expect(await query('select id from app_timings')).toEqual([{ id: 'new' }]);
  });

  it('drops the steps someone took in the app 90 days after their first, and takes no more of them', async () => {
    await syncWorldGuide(fakeApi({ ...none, journeys: [report('a', 'over', 91, [step(1)]), report('b', 'last-day', 90, [step(1)])] }).api, system);
    expect(await query('select id from journeys')).toEqual([{ id: 'last-day' }]);
    await query(`update journeys set started_on = started_on - 1`);
    await syncWorldGuide(new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch), system);
    expect(await query('select journey from journey_steps')).toEqual([]);
  });

  it('leaves a demo database alone: its personas sign in without a password', async () => {
    await setSetting('demo_data', true);
    const f = fakeApi({ ...none, users: [{ uid: 'u9' }] });
    expect((await syncWorldGuide(f.api, system)).error).toContain('demo data');
    expect(f.calls).toEqual([]);
    expect(await query(`select uid from app_users where uid = 'u9'`)).toEqual([]);
    expect(await one(`select outcome from audit_log where action = 'sync.run' order by id desc limit 1`)).toEqual({ outcome: 'failure' });
    await setSetting('demo_data', null);
  });

  it('stops where it is when its database becomes a demo in the meantime', async () => {
    const f = fakeApi({ ...none, users: ['h1', 'h2', 'h3', 'h4'].map((uid) => ({ uid })), usage: [ev('h-call', 'h1', 0.1)] });
    const api = new WorldGuideApi('https://fn.example/adminApi', 'k', (async (input: string | URL, init?: RequestInit) => {
      if (f.calls.length === 1) await setSetting('demo_data', true); // while the second page of users is on its way
      return f.fetch(input, init);
    }) as typeof fetch);
    expect(await syncWorldGuide(api, system)).toEqual({ error: expect.stringContaining('demo data') });
    expect(await query(`select uid from app_users where uid like 'h%' order by uid`)).toEqual([{ uid: 'h1' }, { uid: 'h2' }]);
    expect(f.calls).toHaveLength(2);
    expect(await one(`select outcome from audit_log where action = 'sync.run' order by id desc limit 1`)).toEqual({ outcome: 'failure' });
    await setSetting('demo_data', null);
  });
});

describe('text that Postgres refuses', () => {
  beforeAll(resetDb);

  it('doesn’t stop the rows behind it, least of all a deleted account', async () => {
    const r = await syncWorldGuide(fakeApi({
      users: [{ uid: 'u1', email: 'one@x.example', displayName: 'One\0 Person' }],
      usage: [{ ...ev('e1', 'u1', 0.02, morning(1)), placeId: 'ChIJ\0x' }],
      audit: [
        { id: 'a1', occurredAt: morning(1), action: 'trial.reset', targetUid: 'u1', details: { reason: 'half \uD83D an emoji', 'na\0me': ['\0'] } },
        { id: 'a2', occurredAt: morning(0), action: 'account.delete', targetUid: 'u1', details: {} },
      ],
      traces: [],
      // The emoji sits across the 80th character, where the text is cut.
      hot: [hot('a', 82, { signals: [{ label: 'Quote', value: `${'x'.repeat(79)}🎉 and more` }] })],
    }).api, system);
    expect(r.error).toBeUndefined();
    expect(await query('select uid, email, display_name from app_users')).toEqual([{ uid: 'u1', email: null, display_name: null }]);
    expect(await query('select uid, place_id from usage_events')).toEqual([{ uid: 'deleted', place_id: 'ChIJx' }]);
    expect(await one(`select details from app_audit_events where id = 'a1'`)).toEqual({ details: { reason: 'half \uFFFD an emoji', name: [''] } });
    expect(await one(`select signals->0->>'value' as value from hot_places`)).toEqual({ value: 'x'.repeat(79) });
  });
});

describe('an account that is deleted while something of it is still being written', () => {
  beforeAll(resetDb);
  const uid = 'uid-leaving';
  const deleted = { id: 'gone', occurredAt: morning(1), action: 'account.delete', targetUid: uid, details: {} };
  const minutes = (n: number) => new Date(Date.parse(morning(1)) + n * 60_000).toISOString();
  /** `named` is whom its errors are about, and `who` whose request it is. */
  const guide = (id: string, at: string, who = uid, named = who): ApiTrace => ({
    id, occurredAt: at, name: 'POST /streamPlaceContent', route: '/streamPlaceContent', status: 'ok', durationMs: 30_000, uid: who, requestId: `r-${id}`, cache: 'miss',
    spans: [
      { spanId: 's', name: 'root', depth: 0, step: 'request', attributes: { 'user.id': who } },
      // The old release kept what the database said, and that names the document.
      { spanId: 'w', name: 'metering.request', depth: 1, step: 'metering', status: 'error', statusMessage: `5 NOT_FOUND: No document to update: documents/users/${named}`, attributes: { 'error.type': '5' }, events: [{ name: 'exception', offsetMs: 9, attributes: { 'exception.message': `documents/users/${named}/lists/${named}-2` } }] },
    ],
  });

  it('loses its id there too, and never gets it back', async () => {
    const f = fakeApi({
      users: [], audit: [deleted],
      usage: [ev('before', uid, 0.1, minutes(-60)), ev('during', uid, 0.1, minutes(1)), ev('someone', 'u2', 0.1, minutes(1))],
      // The backend had already taken the id off the last one, but not out of its error.
      traces: [guide('t-during', minutes(-1)), guide('t-someone', minutes(-1), 'u2'), guide('t-unlinked', minutes(-2), 'deleted', uid)],
    });
    const uids = async () => ({
      paid: await query('select id, uid, anonymized_at is not null as anonymous from usage_events order by id'),
      traces: await query(`select t.trace_id as id, t.uid, s.attributes->>'user.id' as span, e.status_message as error, e.events->0->'attributes'->>'exception.message' as exception
        from traces t join trace_spans s using (trace_id) join trace_spans e using (trace_id) where s.span_id = 's' and e.span_id = 'w' order by 1`),
    });
    const expected = {
      paid: [{ id: 'before', uid: 'deleted', anonymous: true }, { id: 'during', uid: 'deleted', anonymous: true }, { id: 'someone', uid: 'u2', anonymous: false }],
      traces: ['deleted', 'u2', 'deleted'].map((who, i) => ({
        id: ['t-during', 't-someone', 't-unlinked'][i], uid: who, span: who, error: `5 NOT_FOUND: No document to update: documents/users/${who}`, exception: `documents/users/${who}/lists/${who}-2`,
      })),
    };
    await syncWorldGuide(f.api, system);
    expect(await uids()).toEqual(expected);
    // The end of the list is read again on every sync, and here the backend never took the id out of its own copy.
    await query('delete from sync_state');
    await syncWorldGuide(f.api, system);
    expect(await uids()).toEqual(expected);
  });
});

describe('rows that arrive late', () => {
  beforeAll(resetDb);

  it('are still picked up when quicker ones that began after them came first', async () => {
    const run = (id: string, minutesAgo: number) => ({ id, job: 'area', occurredAt: new Date(Date.now() - minutesAgo * 60_000).toISOString() });
    const f = fakeApi({ ...none, jobs: [run('a', 60), run('b', 40), run('c', 4), run('d', 2), run('e', 1)] });
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ jobs: 5 });
    // It began five minutes ago and has only just finished.
    f.data.jobs = [run('a', 60), run('b', 40), run('slow', 5), run('c', 4), run('d', 2), run('e', 1)];
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ jobs: 1 });
    expect(f.calls.filter((c) => c.includes('/jobs') && !c.includes('cursor'))).toHaveLength(1); // and what is long done isn't read again
    expect(await one('select count(*)::int as n from job_runs')).toEqual({ n: 6 });
  });
});

describe('what a request says about itself', () => {
  beforeAll(resetDb);
  const guide = (patch: Partial<ApiTrace>): ApiTrace => ({ id: 't1', occurredAt: morning(1), name: 'POST /streamPlaceContent', route: '/streamPlaceContent', status: 'ok', statusCode: 200, durationMs: 9000, uid: 'u1', cache: 'miss', spans: [], ...patch });
  const row = (id: string) => one('select uid, cache, service_release, first_words_ms, photos_ms, complete_ms from traces where trace_id = $1', [id]);

  it('one that was refused is no guide, whatever it says about a saved one', async () => {
    for (const statusCode of [401, 402, 429]) {
      const refused = guide({ id: `no-${statusCode}`, statusCode, durationMs: 120, service: { release: '2.1.0' }, milestones: null });
      expect(milestonesOf(refused)).toEqual({ firstWords: null, photos: null, firstAudio: null, complete: null });
      await insertTraces(pool(), [refused]);
      expect(await row(refused.id)).toMatchObject({ cache: null, first_words_ms: null, complete_ms: null });
    }
  });

  it('one stored before the console knew releases gets its release and its times later', async () => {
    const now = { service: { release: '2.1.0' }, milestones: { firstWordsMs: 900, photosMs: 500, firstAudioMs: 2000, guideMs: 4000 } };
    expect(await insertTraces(pool(), [guide({})])).toBe(1);
    expect(await row('t1')).toMatchObject({ service_release: null, first_words_ms: 9000 });
    expect(await insertTraces(pool(), [guide(now)])).toBe(0); // changed, not new
    const known = { uid: 'u1', cache: 'miss', service_release: '2.1.0', first_words_ms: 900, photos_ms: 500, complete_ms: 4000 };
    expect(await row('t1')).toEqual(known);
    // Neither an older answer nor a deleted account brings anything back.
    await insertTraces(pool(), [guide({ uid: 'deleted' })]);
    await insertTraces(pool(), [guide(now)]);
    expect(await row('t1')).toMatchObject({ uid: 'deleted' });
  });
});

describe('when the reader got each part of a guide', () => {
  const base: ApiTrace = { id: 't', occurredAt: '2026-12-20T06:00:00.000Z', name: 'POST /streamPlaceContent', route: '/streamPlaceContent', status: 'ok', durationMs: 9000, cache: 'miss' };
  const spans = [
    { spanId: 'r', name: 'root', depth: 0, step: 'request', startOffsetMs: 0, durationMs: 9000, events: [{ name: 'wg.first_byte', offsetMs: 180 }] },
    { spanId: 'l', name: 'chat', depth: 1, step: 'llm', startOffsetMs: 700, durationMs: 4000, events: [{ name: 'gen_ai.first_chunk', offsetMs: 1500 }] },
    { spanId: 'p', name: 'photos', depth: 1, step: 'photos', startOffsetMs: 4700, durationMs: 600, events: [] },
    { spanId: 'a', name: 'tts', depth: 1, step: 'tts', startOffsetMs: 4700, durationMs: 4000, status: 'error' as const, events: [] },
  ];

  it('uses the milestones the backend reports', () => {
    expect(milestonesOf({ ...base, spans, milestones: { firstWordsMs: 900, photosMs: 1200, firstAudioMs: null, guideMs: 5000 } })).toEqual({ firstWords: 900, photos: 1200, firstAudio: null, complete: 5000 });
    const planner = { ...base, route: '/itineraryChat', cache: null, spans: [], milestones: { firstWordsMs: 800, photosMs: null, firstAudioMs: null, guideMs: 4000 } };
    expect(milestonesOf(planner)).toEqual({ firstWords: 800, photos: null, firstAudio: null, complete: 4000 });
  });
  it('works them out from the spans of older traces', () => {
    // The old backend sent photos with its last message, however soon it had found them. Its narration failed here.
    // The text was on the screen as Claude wrote it, so the reader had all of it when the writing was over (700 + 4000).
    expect(milestonesOf({ ...base, spans })).toEqual({ firstWords: 1500, photos: 9000, firstAudio: null, complete: 4700 });
    const atOnce = milestonesOf({ ...base, route: '/getPlaceContent', spans: spans.map((s) => ({ ...s, events: s.depth ? s.events : [] })) });
    expect([atOnce.firstWords, atOnce.complete]).toEqual([9000, 9000]); // not streamed
    expect(milestonesOf({ ...base, cache: 'hit', durationMs: 400, spans: spans.slice(0, 1) })).toEqual({ firstWords: 180, photos: null, firstAudio: null, complete: 180 });
  });
  it('gives the same answer as the migration that fills in older traces', async () => {
    const at = (id: string, patch: Partial<ApiTrace>) => ({ ...base, id, spans, ...patch }) as ApiTrace;
    await insertTraces(pool(), [
      at('m1', {}), at('m2', { route: '/getPlaceContent' }), at('m3', { cache: 'hit', durationMs: 400, spans: spans.slice(0, 1) }),
      at('m4', { cache: 'hit', durationMs: 300, spans: [{ ...spans[0]!, events: [] }] }), at('m5', { status: 'error' }), at('m6', { cache: null }),
      at('m7', { spans: spans.map((s) => ({ ...s, status: undefined, events: s.depth ? s.events : [] })) }),
      at('m8', { spans: spans.map((s) => (s.step === 'llm' ? { ...s, status: 'error' as const } : s)) }), // Claude failed, and another model wrote it
    ]);
    const read = () => query(`select trace_id, first_words_ms, photos_ms, first_audio_ms, complete_ms from traces where trace_id like 'm_' order by trace_id`);
    const synced = await read();
    expect(synced).toHaveLength(8);
    await query('update traces set first_words_ms = null, photos_ms = null, first_audio_ms = null, complete_ms = null');
    const sql = await readFile('db/migrations/006_discover_and_speed.sql', 'utf8');
    await query(sql.match(/with marks as[\s\S]+?;/)![0]);
    expect(await read()).toEqual(synced);
  });
  it('has nothing to say about failures and requests that are not guides', () => {
    expect(milestonesOf({ ...base, status: 'error', spans }).complete).toBeNull();
    expect(milestonesOf({ ...base, route: '/walkHighlights', cache: null, spans: [] }).firstWords).toBeNull();
  });
});
