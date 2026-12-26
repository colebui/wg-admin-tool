// Before and after: how long people wait for each part of the app, compared between releases.
//
// Two sources, both real use. Backend traces say when each part of a guide was ready (milestones, see
// milestonesOf in worldguide.ts) and which backend release served it; requests from before releases were
// recorded have none, and are the "before". The phone's own timings (adminApi /timings) say how long a
// person waited, network and drawing included.
import { query } from './db';
import { PAGES, type Page } from './pages';
import { readable } from './providers';
import { GUIDE_TEXT } from './traces';

/** The goal for the December 2026 rebuild. */
export const TARGET = 10;
/** How many times faster. Rounded, but 9.97 stays "9.9x": "10.0x" would claim the goal was reached. */
export const times = (factor: number) => `${factor >= TARGET ? factor.toFixed(0) : Math.min(factor, TARGET - 0.1).toFixed(1)}x`;
/**
 * A median of fewer than this many requests says little. For the new release that means waiting for more.
 * The old one is gone and won't get more, so a small "before" is judged anyway and said out loud.
 */
export const MIN_SAMPLE = 20;

/** What isn't ours to make faster: Claude's first word, Claude writing all of a guide, and the voice's first sentences. */
export type Floor = 'first_token' | 'writing' | 'voice';

interface Measure {
  key: string;
  label: string;
  detail?: string;
  waitsFor: Floor | null;
  /** The wait it is held against, when the old backend didn't have this one. */
  before?: string;
}

const NEW = 'new guide';
const AHEAD = 'text written ahead';
export const MEASURES: Measure[] = [
  { key: 'saved_complete', label: 'Open a saved guide', waitsFor: null },
  { key: 'new_words', label: 'First words', detail: NEW, waitsFor: 'first_token' },
  { key: 'new_photos', label: 'Photos', detail: NEW, waitsFor: null },
  { key: 'new_audio', label: 'Listening can start', detail: NEW, waitsFor: 'voice' },
  { key: 'new_complete', label: 'All the text', detail: NEW, waitsFor: 'writing' },
  // The last chapter can only be spoken once it is written.
  { key: 'new_everything', label: 'Everything, narrated', detail: NEW, waitsFor: 'writing' },
  // The first to open one of these places had to wait for a new guide before.
  { key: 'ahead_words', label: 'First words', detail: AHEAD, waitsFor: null, before: 'new_words' },
  { key: 'ahead_complete', label: 'All the text', detail: AHEAD, waitsFor: null, before: 'new_complete' },
  { key: 'ahead_audio', label: 'Listening can start', detail: AHEAD, waitsFor: 'voice', before: 'new_audio' },
];

export const ACTIONS: Record<string, string> = {
  launch_to_pins: 'Open the app, see pins',
  tap_to_first_words: 'Tap a place, first words',
  tap_to_photos: 'Tap a place, photos',
  tap_to_guide: 'Tap a place, whole guide',
  listen_to_sound: 'Press Listen, hear it',
};

export interface Stat {
  n: number;
  p50: number;
  p95: number;
}

export interface Comparison {
  key: string;
  label: string;
  /** Which of these waits, in a few words. */
  detail?: string;
  before: Stat | null;
  now: Stat | null;
  /** before.p50 / now.p50. Above 1 is faster. */
  factor: number | null;
  verdict: Verdict | null;
}

export type Verdict =
  | { kind: 'early'; n: number }
  | { kind: 'reached' }
  /** 10x can't be reached, because one step that isn't ours already takes longer than the target. */
  | { kind: 'limit'; target: number; floor: number; what: Floor }
  | { kind: 'short'; target: number };

/** Judges one comparison against the 10x goal, with Claude's or the voice's own time as the floor where it applies. */
export function judge(before: Stat | null, now: Stat | null, floor: { what: Floor; ms: number | null } | null): Verdict | null {
  if (!before || !now || !now.p50) return null;
  if (now.n < MIN_SAMPLE) return { kind: 'early', n: now.n };
  const target = before.p50 / TARGET;
  if (now.p50 <= target) return { kind: 'reached' };
  if (floor?.ms && floor.ms > target) return { kind: 'limit', target, floor: floor.ms, what: floor.what };
  return { kind: 'short', target };
}

const compare = (key: string, label: string, before: Stat | null, now: Stat | null, floor: Parameters<typeof judge>[2]): Comparison => ({
  key, label, before, now, factor: before && now && now.p50 ? before.p50 / now.p50 : null, verdict: judge(before, now, floor),
});

export interface GuideSpeed {
  /** The newest backend release in the traces, or null while only the old backend has sent any. */
  release: string | null;
  since: Date | null;
  rows: Comparison[];
  /** Median time Claude and the voice themselves need, from the same traces: nothing on our side can go below it. */
  floors: Record<Floor, number | null>;
}

/**
 * The newest release over the last `days` days, against everything the backend before it left behind. That
 * one has no date limit: it is gone, and a sliding window would lose a little more of it every day.
 */
export async function guideSpeed(days = 90): Promise<GuideSpeed> {
  const [newest] = await query<{ release: string; since: Date }>(
    `select service_release as release, min(occurred_at) as since from traces
      where service_release is not null group by 1 order by max(occurred_at) desc limit 1`,
  );
  const release = newest?.release ?? null;
  // The newest release's guides that Claude or the voice worked on.
  const MADE = `t.cache = 'miss' and t.status = 'ok' and s.status <> 'error'
    and t.occurred_at >= now() - make_interval(days => $1) and t.service_release is not distinct from $2`;
  const [stats, [floor]] = await Promise.all([
    query<Stat & { release: string; measure: string }>(
      `select coalesce(t.service_release, '') as release, m.measure, count(*)::int as n,
              percentile_cont(0.5) within group (order by m.ms) as p50, percentile_cont(0.95) within group (order by m.ms) as p95
         from traces t cross join lateral (select ${GUIDE_TEXT} as guide) g cross join lateral (values
           (g.guide || '_words', case when t.route = '/streamPlaceContent' then t.first_words_ms end),
           (g.guide || '_photos', t.photos_ms),
           (g.guide || '_audio', t.first_audio_ms),
           (g.guide || '_complete', t.complete_ms),
           (g.guide || '_everything', t.duration_ms)
         ) as m (measure, ms)
        where t.status = 'ok' and g.guide is not null and m.ms is not null
          and (t.service_release is null or (t.service_release = $2 and t.occurred_at >= now() - make_interval(days => $1)))
        group by 1, 2`,
      [days, release],
    ),
    query<Record<Floor, number | null>>(
      `select
         (select percentile_cont(0.5) within group (order by (s.attributes->>'gen_ai.response.time_to_first_chunk')::float8 * 1000)
            from trace_spans s join traces t using (trace_id) where s.step = 'llm' and s.depth = 1 and ${MADE}) as first_token,
         (select percentile_cont(0.5) within group (order by s.duration_ms)
            from trace_spans s join traces t using (trace_id) where s.step = 'llm' and s.depth = 1 and ${MADE}) as writing,
         -- The first of a guide's recordings is its beginning.
         (select percentile_cont(0.5) within group (order by b.ms) from (
            select distinct on (s.trace_id) s.duration_ms as ms
              from trace_spans s join traces t using (trace_id) where s.step = 'tts' and s.depth = 2 and ${MADE}
             order by s.trace_id, s.start_offset_ms
          ) b) as voice`,
      [days, release],
    ),
  ]);
  const find = (rel: string, key: string): Stat | null => {
    const r = stats.find((s) => s.release === rel && s.measure === key);
    return r ? { n: r.n, p50: r.p50, p95: r.p95 } : null;
  };
  return {
    release,
    since: newest?.since ?? null,
    floors: floor!,
    rows: MEASURES.flatMap((m) => {
      const [before, now] = [find('', m.before ?? m.key), release ? find(release, m.key) : null];
      if (!now && (!before || m.before)) return []; // a borrowed "before" alone says nothing
      return [{ ...compare(m.key, m.label, before, now, m.waitsFor ? { what: m.waitsFor, ms: floor![m.waitsFor] } : null), detail: m.detail }];
    }),
  };
}

export interface AppSpeed {
  release: string | null;
  previous: string | null;
  rows: Comparison[];
}

/** The phone's own timings: the newest app release against the oldest one that sent any. */
export async function appSpeed(days = 90): Promise<AppSpeed> {
  const rows = await query<{ release: string }>(
    `select distinct coalesce(release, '') as release from app_timings where occurred_at >= now() - make_interval(days => $1)`,
    [days],
  );
  if (!rows.length) return { release: null, previous: null, rows: [] };
  // By version, with "" (before releases were recorded) first. By date, one old phone would make its version the newest.
  const releases = rows.map((r) => r.release).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const newest = releases.at(-1)!;
  const oldest = releases.length > 1 ? releases[0]! : null;
  // Compared apart: what the phone had fetched before the tap, and what it had to ask for. Mixed, a week
  // with more of the first would look like faster code.
  const stats = await query<Stat & { release: string; key: string; action: string; cache: string | null }>(
    `select coalesce(release, '') as release, action || coalesce(':' || cache, '') as key, action, cache, count(*)::int as n,
            percentile_cont(0.5) within group (order by duration_ms) as p50, percentile_cont(0.95) within group (order by duration_ms) as p95
       from app_timings where occurred_at >= now() - make_interval(days => $1) group by 1, 2, 3, 4`,
    [days],
  );
  const order = Object.keys(ACTIONS);
  const rank = (a: string) => (order.indexOf(a) + order.length + 1) % (order.length + 1); // actions we have no name for go last
  const kinds = [...new Map(stats.map((s) => [s.key, s])).values()].sort((a, b) => rank(a.action) - rank(b.action) || a.key.localeCompare(b.key));
  const find = (rel: string | null, key: string): Stat | null => {
    const r = rel === null ? undefined : stats.find((s) => s.release === rel && s.key === key);
    return r ? { n: r.n, p50: r.p50, p95: r.p95 } : null;
  };
  // For opening the app, a "hit" is an app that iOS had already started, for Walk mode for example.
  const had = ({ action, cache }: { action: string; cache: string | null }) =>
    cache === 'hit' ? (action === 'launch_to_pins' ? 'already running' : 'already on the phone') : cache === 'miss' ? 'not on the phone yet' : undefined;
  return {
    release: newest || null,
    previous: oldest,
    rows: kinds.map((k) => ({ ...compare(k.key, ACTIONS[k.action] ?? readable(k.action), find(oldest, k.key), find(newest, k.key), null), detail: had(k) })).filter((r) => r.before || r.now),
  };
}

// ---------- This console ----------

export interface PageSpeed {
  page: string;
  opens: number;
  /** From a click inside the console to the new page being drawn. */
  p50: number | null;
  p95: number | null;
  loads: number;
  /** From entering the address to the first drawing. */
  load_p50: number | null;
}

export const pageSpeed = (days = 30) =>
  query<PageSpeed>(
    `select page, count(*) filter (where kind = 'navigate')::int as opens, count(*) filter (where kind = 'load')::int as loads,
            percentile_cont(0.5) within group (order by duration_ms) filter (where kind = 'navigate') as p50,
            percentile_cont(0.95) within group (order by duration_ms) filter (where kind = 'navigate') as p95,
            percentile_cont(0.5) within group (order by duration_ms) filter (where kind = 'load') as load_p50
       from page_timings where occurred_at >= now() - make_interval(days => $1)
      group by page order by count(*) desc, page`,
    [days],
  );

export interface PageTiming {
  page: Page;
  kind: 'load' | 'navigate';
  ms: number;
}

/** Checks what a browser sent. Anything odd is dropped. */
export function parsePageTimings(body: unknown): PageTiming[] {
  const list = Array.isArray(body) ? body.slice(0, 50) : [];
  return list.flatMap((r) => {
    const { page, kind, ms } = (r ?? {}) as Record<string, unknown>;
    if (!(PAGES as readonly unknown[]).includes(page) || (kind !== 'load' && kind !== 'navigate')) return [];
    if (typeof ms !== 'number' || !(ms > 0 && ms < 60_000)) return [];
    return [{ page: page as Page, kind, ms: Math.round(ms * 10) / 10 }];
  });
}

export async function insertPageTimings(rows: PageTiming[]) {
  if (!rows.length) return 0;
  await query('insert into page_timings (page, kind, duration_ms) select * from unnest($1::text[], $2::text[], $3::float8[])', [
    rows.map((r) => r.page), rows.map((r) => r.kind), rows.map((r) => r.ms),
  ]);
  if (Math.random() < 0.02) await query(`delete from page_timings where occurred_at < now() - interval '90 days'`);
  return rows.length;
}
