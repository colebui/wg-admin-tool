import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, pool, query, one } from '@/lib/db';
import { insertTraces, type ApiTrace } from '@/lib/worldguide';
import { perfSummary, stepStats, typicalGeneration, topFailures, slowTraces, getTrace, traceSpans, traceCost, userPerf, dailyLatency, spanLabel } from '@/lib/traces';
import { duration } from '@/lib/format';
import { maskJson, maskPlacePath } from '@/lib/mask';
import { generateUsage, insertUsageRows, rng } from '../scripts/usage-gen';
import { DEMO_REVISIONS, FAST_RELEASE, seedDemoTraces } from '../scripts/trace-gen';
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

    const failures = await topFailures(7);
    // Leaf-most failing spans only: the Wikipedia GET, not also its parent grounding span.
    expect(failures.map((f) => f.step).sort()).toEqual(['llm', 'places', 'wikipedia']);
  });

  it('builds realistic demo traces that line up with usage and cost', async () => {
    await query('delete from traces');
    const now = Date.now();
    await query(`insert into app_users (uid, is_anonymous, plan, created_at) values ('u1', false, 'free', now() - interval '90 days'), ('u2', true, 'free', now() - interval '90 days')`);
    const rows = generateUsage([{ uid: 'u1', weight: 1, joined: 89, premiumShare: 0.3 }, { uid: 'u2', weight: 0.6, joined: 89, premiumShare: 0.1 }], rng(7), { now, days: 90 });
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
    expect(maskPlacePath('/v1/places/ChIJLU7jZClu5kcR4PcOOO6p3I0', true)).toBe('/v1/places/***p3I0');
    expect(maskPlacePath('/w/api.php', true)).toBe('/w/api.php');
  });
});
