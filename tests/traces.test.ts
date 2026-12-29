import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, pool, query, one } from '@/lib/db';
import { insertAppAudit, insertTraces, type ApiTrace } from '@/lib/worldguide';
import { appAuditLog } from '@/lib/spend';
import { perfSummary, stepStats, typicalGeneration, topFailures, slowTraces, getTrace, traceSpans, traceCost, userPerf, dailyLatency, spanLabel, routeLabel, routeStats, nobodyLabel } from '@/lib/traces';
import { duration } from '@/lib/format';
import { maskJson } from '@/lib/mask';
import { generateUsage, insertUsageRows, rng } from '../scripts/usage-gen';
import { AHEAD_DAYS, DEMO_REVISIONS, FAST_RELEASE, seedDemoTraces } from '../scripts/trace-gen';
import fixture from './fixtures/traces.json';

beforeAll(resetDb);
afterAll(closePool);

describe('trace queries (Performance screen)', () => {
  it('works on real backend traces from the emulator', async () => {
    // Re-date the fixture into the current window.
    const events = (fixture.events as unknown as ApiTrace[]).map((t, i) => ({ ...t, occurredAt: new Date(Date.now() - (i + 1) * 60_000).toISOString() }));
    await insertTraces(pool(), events);
    const miss = events.find((t) => t.cache === 'miss')!;

    const spans = await traceSpans(miss.id);
    expect(spans[0]!.depth).toBe(0); // tree order: root first, children right after their parent
    for (let i = 1; i < spans.length; i++) {
      const parentIdx = spans.findIndex((s) => s.span_id === spans[i]!.parent_span_id);
      expect(parentIdx).toBeGreaterThanOrEqual(0);
      expect(parentIdx).toBeLessThan(i);
    }
    const t = await getTrace(miss.id);
    expect(t?.status).toBe('error');

    const s = await perfSummary(7);
    expect(s.current.requests).toBe(3);
    expect(s.current.errors).toBe(1);
    expect(s.current.rejected).toBe(1); // the 401 is an outcome, not an error

    // Leaf-most failing spans only: the Wikipedia GET, not also its parent grounding span.
    const failed = async () => (await topFailures(7)).map((f) => f.step).sort();
    expect(await failed()).toEqual(['llm', 'places', 'wikipedia']);
    // Nor what stopped someone who had no tokens left.
    await query('update traces set status_code = 429 where trace_id = $1', [miss.id]);
    expect(await failed()).toEqual([]);
  });

  it('builds realistic demo traces that line up with usage and cost', async () => {
    await query('delete from traces');
    const now = Date.now();
    await query(`insert into app_users (uid, is_anonymous, plan, created_at) values ('u1', false, 'free', now() - interval '90 days'), ('u2', true, 'free', now() - interval '90 days')`);
    const rows = generateUsage([{ uid: 'u1', weight: 1, joined: 89, premiumShare: 0.3 }, { uid: 'u2', weight: 0.6, joined: 89, premiumShare: 0.1 }], rng(7), { now, days: 90, aheadFrom: now - AHEAD_DAYS * 86_400_000 });
    await insertUsageRows(pool(), rows);

    const n = await seedDemoTraces(pool(), { now });
    expect(n).toBeGreaterThan(50);
    expect(await one(`select count(*)::int as n from traces where service_revision not like $1`, [DEMO_REVISIONS])).toEqual({ n: 0 });
    // Every generated guide's trace joins to its cost rows.
    const joined = await one<{ n: number; with_cost: number }>(
      `select count(*)::int as n, count(*) filter (where exists (select 1 from usage_events e where e.request_id = t.request_id))::int as with_cost
         from traces t where cache = 'miss' and status = 'ok'`,
    );
    expect(joined!.with_cost).toBe(joined!.n);
    // Claude cost nothing for the ones whose text was written ahead, and their text is there right away.
    const ahead = await query<{ written: boolean; at: Date }>(
      `select occurred_at as at, exists (select 1 from usage_events e where e.request_id = t.request_id and e.operation = 'place_content') as written
         from traces t where cache = 'miss' and status = 'ok' and model is null order by 1`,
    );
    expect(ahead.length).toBeGreaterThan(5);
    expect(ahead.some((t) => t.written)).toBe(false);
    expect(ahead[0]!.at.getTime()).toBeGreaterThan(now - AHEAD_DAYS * 86_400_000 - 1000);
    const week = (await perfSummary(7)).current;
    expect(week.ahead).toBe(ahead.length);
    expect(week.p50Ahead).toBeGreaterThan(300);
    expect(week.p50Ahead).toBeLessThan(1500);
    // Nothing older than 60 days, nothing in the future.
    expect(await one(`select count(*)::int as n from traces where occurred_at < now() - interval '61 days' or occurred_at > now()`)).toEqual({ n: 0 });

    const steps = await stepStats(30);
    expect(steps.map((x) => x.step)).toEqual(['auth', 'metering', 'cache', 'places', 'wikipedia', 'llm', 'photos', 'tts']);
    const llm = steps.find((x) => x.step === 'llm')!;
    expect(llm.p50).toBeGreaterThan(3000);
    expect(llm.p95).toBeGreaterThanOrEqual(llm.p50);

    const typical = await typicalGeneration(30, FAST_RELEASE);
    expect(typical.release).toBe(FAST_RELEASE);
    expect(typical.rows.map((r) => spanLabel(r.name, r.step))).toContain('AI writing');
    expect(typical.total).toBeLessThan((await typicalGeneration(30)).total);
    // One step after the other before 2.1.0. Since then photos are found and chapters spoken while Claude is still writing.
    const afterWriting = (release: string | null) =>
      one<{ photos: number; narration: number }>(
        `select percentile_cont(0.5) within group (order by p.start_offset_ms - l.start_offset_ms - l.duration_ms) as photos,
                percentile_cont(0.5) within group (order by n.start_offset_ms - l.start_offset_ms - l.duration_ms) as narration
           from traces t join trace_spans l using (trace_id) join trace_spans p using (trace_id) join trace_spans n using (trace_id)
          where t.cache = 'miss' and t.status = 'ok' and t.service_release is not distinct from $1
            and (l.step, l.depth, p.step, p.depth, n.step, n.depth) = ('llm', 1, 'photos', 1, 'tts', 1)`,
        [release],
      );
    const [old, fast] = [await afterWriting(null), await afterWriting(FAST_RELEASE)];
    expect(old!.photos).toBeGreaterThanOrEqual(0);
    expect(old!.narration).toBeCloseTo(old!.photos, 0);
    expect(fast!.photos).toBeLessThan(0);
    expect(fast!.narration).toBeLessThan(0);

    const daily = await dailyLatency(30);
    expect(daily).toHaveLength(30);

    const slow = await slowTraces(30, { limit: 5 });
    expect(slow.every((r) => r.status === 'ok')).toBe(true);
    expect(slow[0]!.duration_ms).toBeGreaterThanOrEqual(slow[4]!.duration_ms);
    const failed = await slowTraces(30, { errorsOnly: true, limit: 5 });
    expect(failed.every((r) => r.status === 'error')).toBe(true);

    const withCost = slow.find((r) => r.request_id);
    if (withCost) expect((await traceCost(withCost.request_id!)).length).toBeGreaterThanOrEqual(3);
    expect((await userPerf('u1', 30)).requests).toBeGreaterThan(0);
  });

  it('counts a guide as new only when Claude wrote it', async () => {
    await resetDb();
    const step = (name: string, step: string, durationMs: number) => ({ spanId: name, name, depth: 1, step, startOffsetMs: 300, durationMs, events: [] });
    const guide = (id: string, durationMs: number, patch: Partial<ApiTrace>): ApiTrace => ({
      id, occurredAt: new Date().toISOString(), name: 'POST /streamPlaceContent', route: '/streamPlaceContent', status: 'ok', statusCode: 200, durationMs, uid: 'u1', cache: 'miss', spans: [], ...patch,
    });
    await insertTraces(pool(), [
      guide('written', 31_000, { model: 'claude-sonnet-5-6', milestones: { firstWordsMs: 1100, photosMs: 600, firstAudioMs: 6000, guideMs: 27_000 }, spans: [step('write text', 'llm', 26_000)] }),
      guide('ahead', 12_000, { milestones: { firstWordsMs: 350, photosMs: 600, firstAudioMs: 5500, guideMs: 600 }, spans: [step('firestore.get prepared_guides', 'cache', 30)] }),
      guide('failed', 900, { status: 'error' }), // before anyone knew where its text would come from
      guide('saved', 150, { cache: 'hit', milestones: { firstWordsMs: 100, guideMs: 100 } }),
      guide('no such place', 90, { statusCode: 404 }),
      guide('came while it was written', 25_000, { cache: 'along', milestones: null }),
    ]);
    expect((await slowTraces(7)).map((t) => [t.trace_id, t.guide])).toEqual([['written', 'new'], ['came while it was written', 'along'], ['ahead', 'ahead'], ['saved', 'saved'], ['no such place', null]]);
    expect((await getTrace('failed'))!.guide).toBe('new');
    expect((await perfSummary(7)).current).toMatchObject({ generations: 2, ahead: 1, hits: 1, p50Gen: 27_000, p95Gen: 27_000, p50Ahead: 600, p50Hit: 100, firstWords: 1100 });
    expect(await userPerf('u1', 7)).toMatchObject({ requests: 6, p50: 27_000, p95: 27_000 });
    expect((await dailyLatency(7)).at(-1)).toMatchObject({ requests: 6, p50: 27_000, p95: 27_000 });
    expect(await typicalGeneration(7)).toMatchObject({ n: 1, total: 31_000, rows: [{ name: 'write text' }] });
  });

  it('lists every kind of request, and keeps small ones out of a guide’s steps', async () => {
    await resetDb();
    const at = new Date().toISOString();
    const auth = (durationMs: number) => [{ spanId: 'a', name: 'auth.verify', depth: 1, step: 'auth', startOffsetMs: 0, durationMs, events: [] }];
    const request = (id: string, route: string, patch: Partial<ApiTrace> = {}): ApiTrace => ({ id, occurredAt: at, name: `POST ${route}`, route, status: 'ok', durationMs: 80, spans: auth(500), ...patch });
    await insertTraces(pool(), [
      request('g1', '/streamPlaceContent', { cache: 'miss', durationMs: 9000, spans: auth(20) }),
      request('w1', '/walkNearby'), request('w2', '/walkNearby', { status: 'error', statusCode: 500 }), request('n1', '/aRouteFromTheFuture'),
    ]);
    expect((await routeStats(7)).map((r) => [routeLabel(r.route), r.requests, r.errors, r.p50])).toEqual([
      ['Walk mode popular places', 2, 1, 80], ['A route from the future', 1, 0, 80], ['Streamed guide', 1, 0, 9000],
    ]);
    expect(await stepStats(7)).toMatchObject([{ step: 'auth', calls: 1, p50: 20 }]);
  });

  it('says why a request has no user', () => {
    const who = (uid: string | null, status_code = 200, forgotten_at: Date | null = null) => nobodyLabel({ uid, status_code, forgotten_at });
    expect([who('deleted'), who(null, 401), who(null), who(null, 200, new Date())]).toEqual(['Deleted account', 'Not signed in', 'Not recorded', 'Forgotten after 30 days']);
  });
});

describe('World Guide’s own audit log', () => {
  it('filters by action, uid and event title, newest first, and pages by time', async () => {
    await resetDb();
    const row = (id: string, hour: number, action: string, patch = {}) => ({ id, occurredAt: `2026-12-20T0${hour}:00:00.000Z`, action, actorType: 'system', ...patch });
    await insertAppAudit(pool(), [
      row('1', 1, 'trial.reset', { targetUid: 'uid-1' }), row('2', 2, 'event.hide', { details: { title: '100% vinyl' } }), row('3', 3, 'budget.warning'), row('4', 4, 'budget.reached'),
    ] as never);
    const ids = async (f: Omit<Parameters<typeof appAuditLog>[0], 'limit'>) => (await appAuditLog({ limit: 10, ...f })).map((r) => r.id);
    expect(await ids({})).toEqual(['4', '3', '2', '1']);
    expect(await ids({ action: 'budget.' })).toEqual(['4', '3']);
    expect(await ids({ q: 'uid-1' })).toEqual(['1']);
    expect(await ids({ q: '0% vin' })).toEqual(['2']);
    expect(await ids({ q: '%' })).toEqual(['2']); // a percent sign is just that
    expect(await ids({ before: new Date('2026-12-20T03:00:00Z') })).toEqual(['2', '1']);
  });
});

describe('trace formatting and masking', () => {
  it('formats durations', () => {
    expect(duration(0.4)).toBe('<1 ms');
    expect(duration(420.4)).toBe('420 ms');
    expect(duration(9_812)).toBe('9.81 s');
    expect(duration(24_100)).toBe('24.1 s');
    expect(duration(72_000)).toBe('1 m 12 s');
    expect(duration(null)).toBe('—');
  });

  it('masks uids and place ids in span attributes when privacy mode is on', () => {
    const attrs = { 'user.id': 'D8KirXquy3lH1ort28DIUBwLgXar', 'wg.place_id': 'ChIJLU7jZClu5kcR4PcOOO6p3I0', 'gen_ai.request.model': 'gpt-4o' };
    expect(maskJson(attrs, true)).toEqual({ 'user.id': '***gXar', 'wg.place_id': '***p3I0', 'gen_ai.request.model': 'gpt-4o' });
    expect(maskJson(attrs, false)).toEqual(attrs);
    const path = (p: string, privacy = true) => (maskJson({ 'url.path': p }, privacy) as Record<string, string>)['url.path'];
    expect(path('/v1/places/ChIJLU7jZClu5kcR4PcOOO6p3I0')).toBe('/v1/places/***p3I0');
    expect(path('/w/api.php')).toBe('/w/api.php');
    // The title of an article names the place as well. Newer backends leave it out themselves.
    expect(path("/api/rest_v1/page/summary/St.%20Paul's%20Cathedral%20(London)")).toBe('/api/rest_v1/page/summary/***');
    expect(path('/api/rest_v1/page/summary')).toBe('/api/rest_v1/page/summary');
    expect(path('/api/rest_v1/page/media-list/Eiffel_Tower')).toBe('/api/rest_v1/page/media-list/***');
    expect(path('/api/rest_v1/page/media-list/{title}')).toBe('/api/rest_v1/page/media-list/{title}');
    expect(path('/api/rest_v1/page/media-list/Eiffel_Tower', false)).toBe('/api/rest_v1/page/media-list/Eiffel_Tower');
  });
});
