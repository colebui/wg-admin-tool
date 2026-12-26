import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, pool, query } from '@/lib/db';
import { appSpeed, guideSpeed, insertPageTimings, judge, pageSpeed, parsePageTimings, times } from '@/lib/speed';
import { pagePattern } from '@/lib/pages';
import { insertTimings, insertTraces, type ApiTrace } from '@/lib/worldguide';

const stat = (p50: number, n = 40) => ({ n, p50, p95: p50 * 1.5 });
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

describe('the verdict on 10x', () => {
  it('needs both releases, and enough requests on the new one', () => {
    expect(judge(null, stat(500), null)).toBeNull();
    expect(judge(stat(9000), null, null)).toBeNull();
    expect(judge(stat(9000), stat(500, 19), null)).toEqual({ kind: 'early', n: 19 });
    expect(judge(stat(9000, 3), stat(500), null)).toEqual({ kind: 'reached' }); // the old release won't get more requests
  });
  it('says when Claude alone already takes longer than the goal, and only then', () => {
    expect(judge(stat(9000), stat(4000), { what: 'writing', ms: 3500 })).toEqual({ kind: 'limit', target: 900, floor: 3500, what: 'writing' });
    expect(judge(stat(9000), stat(4000), { what: 'first_token', ms: 700 })).toEqual({ kind: 'short', target: 900 });
    expect(judge(stat(9000), stat(4000), null)).toEqual({ kind: 'short', target: 900 });
    expect(judge(stat(9000), stat(900), { what: 'writing', ms: 3500 })).toEqual({ kind: 'reached' });
  });
});

describe('how many times faster', () => {
  it('is never rounded up to the goal, and doesn’t make a wait that stayed the same look slower', () => {
    expect([20.4, 10, 9.99, 9.94, 1.46, 430 / 432, 0.5].map(times)).toEqual(['20x', '10x', '9.9x', '9.9x', '1.5x', '1.0x', '0.5x']);
  });
});

describe('measured from real requests', () => {
  beforeAll(resetDb);
  afterAll(closePool);

  const step = (name: string, step: string, depth: number, startOffsetMs: number, durationMs: number, attributes = {}) => ({ spanId: `${name}${startOffsetMs}`, name, depth, step, startOffsetMs, durationMs, attributes, events: [] });
  const old = (i: number, patch = {}) => ({
    id: `old${i}`, occurredAt: ago(200), name: 'x', route: '/streamPlaceContent', status: 'ok', durationMs: 10_000, cache: 'miss', model: 'gpt-4o', spans: [step('text_to_speech', 'tts', 1, 6000, 3900)], ...patch,
  });
  const fresh = (i: number, patch = {}) => ({
    ...old(i), id: `new${i}`, occurredAt: ago(5), durationMs: 6000, model: 'claude-sonnet-5-6', service: { release: '2.1.0' },
    spans: [
      step('write text', 'llm', 1, 100, 3500, { 'gen_ai.response.time_to_first_chunk': 0.7 }), step('text_to_speech', 'tts', 1, 1000, 5000),
      step('POST api.openai.com', 'tts', 2, 1000, 1200), step('POST api.openai.com', 'tts', 2, 1100, 4400), // the opening, and a longer chapter
    ],
    milestones: { firstWordsMs: 900, photosMs: 500, firstAudioMs: 2500, guideMs: 4000 }, ...patch,
  });
  const many = (n: number, f: (i: number) => unknown) => Array.from({ length: n }, (_, i) => f(i)) as ApiTrace[];
  const row = ({ rows }: Awaited<ReturnType<typeof guideSpeed>>, key: string) => rows.find((r) => r.key === key);

  it('compares the old backend with the newest release, on what the reader got', async () => {
    await insertTraces(pool(), [
      ...many(25, (i) => old(i)), ...many(25, (i) => fresh(i)),
      ...many(25, (i) => old(100 + i, { cache: 'hit', model: null, durationMs: 400 })), ...many(25, (i) => fresh(100 + i, { cache: 'hit', model: null, milestones: { guideMs: 100 }, spans: [] })),
      // Failures say nothing about how long a guide takes.
      ...many(30, (i) => fresh(200 + i, { status: 'error', model: null, durationMs: 50, milestones: null })),
    ]);
    const speed = await guideSpeed();
    expect(speed).toMatchObject({ release: '2.1.0', floors: { first_token: 700, writing: 3500, voice: 1200 } });
    expect(row(speed, 'new_words')).toMatchObject({ before: { n: 25, p50: 10_000 }, now: { n: 25, p50: 900 }, verdict: { kind: 'reached' } });
    expect(row(speed, 'new_words')!.factor).toBeCloseTo(11.1, 1);
    expect(row(speed, 'new_complete')).toMatchObject({ now: { p50: 4000 }, verdict: { kind: 'limit', target: 1000, floor: 3500, what: 'writing' } });
    expect(row(speed, 'new_everything')).toMatchObject({ now: { p50: 6000 }, verdict: { kind: 'limit' } });
    expect(row(speed, 'new_audio')).toMatchObject({ before: { p50: 10_000 }, now: { p50: 2500 }, factor: 4, verdict: { kind: 'limit', target: 1000, floor: 1200, what: 'voice' } });
    expect(row(speed, 'saved_complete')).toMatchObject({ before: { p50: 400 }, now: { p50: 100 }, factor: 4, verdict: { kind: 'short', target: 40 } });
    expect(row(speed, 'new_photos')).toMatchObject({ before: null, factor: null, verdict: null }); // no old guide here had photos
    // Nobody has opened a place with a text written ahead, so there is nothing to say about that.
    expect(speed.rows.map((r) => r.key)).toEqual(['saved_complete', 'new_words', 'new_photos', 'new_audio', 'new_complete', 'new_everything']);
  });

  it('holds a text that was written ahead against the new guide that people had to wait for, and keeps it out of the new ones', async () => {
    const before = await guideSpeed();
    // No model wrote it: that is how the backend's traces say it.
    const ahead = (i: number) => fresh(300 + i, { model: null, durationMs: 12_000, spans: fresh(0).spans.slice(1), milestones: { firstWordsMs: 350, photosMs: 600, firstAudioMs: 1700, guideMs: 600 } });
    await insertTraces(pool(), many(25, ahead));
    const speed = await guideSpeed();
    expect(speed.rows.slice(0, 6)).toEqual(before.rows);
    expect(speed.rows.slice(6)).toMatchObject([
      { key: 'ahead_words', before: { n: 25, p50: 10_000 }, now: { n: 25, p50: 350 }, verdict: { kind: 'reached' } },
      { key: 'ahead_complete', before: { p50: 10_000 }, now: { p50: 600 }, verdict: { kind: 'reached' } },
      { key: 'ahead_audio', before: { p50: 10_000 }, now: { p50: 1700 }, verdict: { kind: 'limit', floor: 1200, what: 'voice' } },
    ]);
  });

  it('keeps the old backend to compare with, however long ago it was replaced', async () => {
    const now = await guideSpeed();
    await query(`update traces set occurred_at = occurred_at - interval '200 days' where service_release is null`);
    const later = await guideSpeed();
    expect(later.rows.map((r) => [r.key, r.before, r.factor])).toEqual(now.rows.map((r) => [r.key, r.before, r.factor]));
    // Of the new one, only what it does lately counts.
    await query(`update traces set occurred_at = occurred_at - interval '91 days' where service_release is not null`);
    expect((await guideSpeed()).rows.map((r) => [r.key, r.now])).toEqual(now.rows.slice(0, 6).map((r) => [r.key, null]).filter(([key]) => key !== 'new_photos'));
  });

  it('keeps what the phone already had apart from what it had to fetch', async () => {
    const timing = (id: string, release: string, durationMs: number, cache: string | null, hours: number) => ({ id, occurredAt: ago(hours), action: cache ? 'tap_to_first_words' : 'launch_to_pins', durationMs, release, cache, network: 'wifi' });
    const twenty = (prefix: string, ...rest: [string, number, string | null, number]) => Array.from({ length: 20 }, (_, i) => timing(`${prefix}${i}`, ...rest));
    await insertTimings(pool(), twenty('a', '1.1.0', 900, 'miss', 50));
    // One release: nothing to compare with yet.
    expect(await appSpeed()).toMatchObject({ release: '1.1.0', previous: null, rows: [{ key: 'tap_to_first_words:miss', before: null, now: { n: 20, p50: 900 }, factor: null }] });

    await insertTimings(pool(), [...twenty('b', '1.2.0', 600, 'miss', 4), ...twenty('c', '1.2.0', 40, 'hit', 3), ...twenty('d', '1.2.0', 700, null, 2), { ...timing('e', '1.2.0', 300, null, 1), cache: 'hit' }]);
    const speed = await appSpeed();
    expect(speed).toMatchObject({ release: '1.2.0', previous: '1.1.0' });
    expect(speed.rows.map((r) => [r.label, r.detail, r.before?.p50 ?? null, r.now?.p50 ?? null])).toEqual([
      ['Open the app, see pins', undefined, null, 700],
      ['Open the app, see pins', 'already running', null, 300],
      ['Tap a place, first words', 'already on the phone', null, 40],
      ['Tap a place, first words', 'not on the phone yet', 900, 600],
    ]);
  });

  it('goes by the version of the app, not by who opened it last', async () => {
    await query('truncate app_timings');
    const timing = (release: string | null, hours: number) => ({ id: `${release}-${hours}`, occurredAt: ago(hours), action: 'launch_to_pins', durationMs: 800, release });
    // One phone never got the update, and is the last to send anything.
    await insertTimings(pool(), [timing('1.10.0', 5), timing('1.9.0', 1)]);
    expect(await appSpeed()).toMatchObject({ release: '1.10.0', previous: '1.9.0' });
    await insertTimings(pool(), [timing(null, 0)]);
    expect(await appSpeed()).toMatchObject({ release: '1.10.0', previous: '' });
  });
});

describe('the console’s own page times', () => {
  afterAll(closePool);

  it('never stores whose page was open', () => {
    expect(pagePattern('/users/abc123')).toBe('/users/[uid]');
    expect(pagePattern('/performance/0af7')).toBe('/performance/[traceId]');
    expect(['/login', '/users/a/b', '/nope'].map(pagePattern)).toEqual([null, null, null]);
  });
  it('drops what no browser of ours would send', async () => {
    const good = { page: '/users', kind: 'navigate', ms: 81.234 };
    const rows = parsePageTimings([good, { ...good, page: '/users/abc123' }, { ...good, kind: 'x' }, { ...good, ms: -1 }, { ...good, ms: 1e9 }, { ...good, ms: '5' }, null, 'x']);
    expect(rows).toEqual([{ page: '/users', kind: 'navigate', ms: 81.2 }]);
    expect(parsePageTimings({ page: '/users' })).toEqual([]);
    expect(parsePageTimings(Array.from({ length: 500 }, () => good))).toHaveLength(50);
    await insertPageTimings([...rows, { page: '/users', kind: 'load', ms: 300 }]);
    expect(await pageSpeed()).toMatchObject([{ page: '/users', opens: 1, loads: 1, p50: 81.2, load_p50: 300 }]);
    expect(Object.keys((await query('select * from page_timings limit 1'))[0]!)).toEqual(['id', 'occurred_at', 'page', 'kind', 'duration_ms']);
  });
});
