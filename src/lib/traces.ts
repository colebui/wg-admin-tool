// Queries behind the Performance screen: OpenTelemetry traces synced from the World Guide backend
// (adminApi GET /traces, contract in world-tour-guide docs/tracing.md).
import { one, query } from './db';
import { readable } from './providers';
import { windows } from './spend';
import { TRACE_MEMORY_DAYS } from './worldguide';

/** Pipeline steps in the order a guide runs them (wg.step on each span). */
export const STEPS = ['auth', 'metering', 'cache', 'places', 'wikipedia', 'llm', 'photos', 'tts', 'storage'] as const;
export type Step = (typeof STEPS)[number];
export const STEP_LABEL: Record<string, string> = {
  request: 'Whole request',
  auth: 'Sign-in check',
  metering: 'Limits check',
  cache: 'Guide cache',
  places: 'Google Places lookup',
  wikipedia: 'Wikipedia grounding',
  llm: 'AI writing',
  photos: 'Photo search',
  tts: 'Narration (TTS)',
  storage: 'Audio upload',
};
/** Friendlier names for spans that share a step (two limit checks before release 2.1.0, cache read and write). */
export const SPAN_LABEL: Record<string, string> = {
  'metering.request': 'Free-tier check',
  'metering.generation': 'Daily limit check',
  'firestore.get places': 'Guide cache lookup',
  'firestore.get prepared_guides': 'Prepared text',
  'firestore.set places': 'Save guide to cache',
  'photos.backfill': 'Photos looked up again',
  'firestore.getAll places': 'Saved guides lookup',
  'firestore.getAll now_cells': 'Hot places and events lookup',
  'firestore.get known_places': 'Well-known places lookup',
};
export const spanLabel = (name: string, step: string | null) => SPAN_LABEL[name] ?? STEP_LABEL[step ?? ''] ?? name;

const ROUTE_LABEL: Record<string, string> = {
  '/streamPlaceContent': 'Streamed guide',
  '/getPlaceContent': 'Guide',
  '/itineraryChat': 'Trip planner',
  '/knownPlaces': 'Well-known places',
  '/mapPins': 'Map pins',
  '/popularPlaces': 'Popular places',
  '/searchPlaces': 'Search',
  '/transitRoute': 'Transit directions',
  '/nearbyGuides': 'Guides fetched before the tap',
  '/nearbyNow': 'What’s hot nearby',
  '/placeEvents': 'What’s on at a place',
  '/walkHighlights': 'Walk mode favorites',
  '/walkNearby': 'Walk mode popular places',
  '/walkReport': 'Walk mode totals',
  '/writeAhead': 'Guide an admin had made',
};
/** The requests that write or fetch a guide. */
const GUIDE_ROUTES = ['/streamPlaceContent', '/getPlaceContent'];
/** What a request was for, in words: "/walkReport" is "Walk mode totals", and an unknown "/searchNearby" is "Search nearby". */
export const routeLabel = (route: string | null) =>
  ROUTE_LABEL[route ?? ''] ?? (route ? readable(route.replace(/^\//, '').replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`)) : 'Request');

/** Below this many generations in the prior window, a "vs prior" comparison is noise. */
export const MIN_PRIOR_SAMPLE = 20;

/**
 * Where a guide's text came from: it was "saved", Claude wrote it as a "new" one, or it had been written "ahead" and
 * waited for the first person to open the place (guide.prepare in the backend's log). Then only the narration is new.
 * Someone who comes while a guide is being written for another request reads "along".
 */
export type GuideText = 'saved' | 'ahead' | 'new' | 'along';
export const GUIDE_TEXT_LABEL: Record<GuideText, string> = { saved: 'Saved', ahead: 'Written ahead', new: 'New', along: 'Read along' };
/** SQL for it. The backend says "miss" for "ahead" and "new", and names the model whenever one wrote the text. Null for other requests. */
export const GUIDE_TEXT = `case when cache = 'hit' then 'saved' when cache = 'along' then 'along' when cache = 'miss' and model is null and complete_ms is not null then 'ahead' when cache = 'miss' then 'new' end`;

export const stepOrder = (s: string | null) => {
  const i = STEPS.indexOf(s as Step);
  return i < 0 ? STEPS.length : i;
};

/** Expected rejections (no token, out of free days, rate limited): outcomes, not errors. */
export const REJECTED_CODES = [401, 402, 429];

export interface PerfSummary {
  requests: number;
  generations: number;
  hits: number;
  ahead: number;
  errors: number;
  rejected: number;
  p50Gen: number | null;
  p95Gen: number | null;
  p50Hit: number | null;
  p50Ahead: number | null;
  firstWords: number | null; // median time to the first words of a new guide
}

/** Until the reader has all the text. A request can go on after that, with narration and saving. */
const READY = 'coalesce(complete_ms, duration_ms)';

async function summaryFor(start: Date, end: Date): Promise<PerfSummary> {
  const row = await one<PerfSummary>(
    `select count(*)::int as "requests",
            count(*) filter (where guide = 'new')::int as "generations",
            count(*) filter (where guide = 'saved')::int as "hits",
            count(*) filter (where guide = 'ahead')::int as "ahead",
            count(*) filter (where status = 'error')::int as "errors",
            count(*) filter (where status_code = any($3::int[]))::int as "rejected",
            percentile_cont(0.5) within group (order by ${READY}) filter (where guide = 'new' and status = 'ok') as "p50Gen",
            percentile_cont(0.95) within group (order by ${READY}) filter (where guide = 'new' and status = 'ok') as "p95Gen",
            percentile_cont(0.5) within group (order by ${READY}) filter (where guide = 'saved' and status = 'ok') as "p50Hit",
            percentile_cont(0.5) within group (order by complete_ms) filter (where guide = 'ahead') as "p50Ahead",
            percentile_cont(0.5) within group (order by first_words_ms) filter (where guide = 'new' and status = 'ok') as "firstWords"
       from traces cross join lateral (select ${GUIDE_TEXT} as guide) g where occurred_at >= $1 and occurred_at < $2`,
    [start, end, REJECTED_CODES],
  );
  return row!;
}

export async function perfSummary(days: number) {
  const { start, end, prevStart, prevEnd } = windows(days);
  const [current, previous] = await Promise.all([summaryFor(start, end), summaryFor(prevStart, prevEnd)]);
  return { current, previous };
}

export interface StepStat {
  step: string;
  calls: number;
  p50: number;
  p95: number;
  errors: number;
}

/**
 * Latency and failures per step of a guide (the root's direct children only). Other requests, such as
 * walk mode's, share the sign-in and limits checks and would blur them, so they're left out.
 */
export async function stepStats(days: number, uid?: string) {
  const { start } = windows(days);
  const rows = await query<StepStat>(
    `select s.step, count(*)::int as calls,
            percentile_cont(0.5) within group (order by s.duration_ms) as p50,
            percentile_cont(0.95) within group (order by s.duration_ms) as p95,
            count(*) filter (where s.status = 'error')::int as errors
       from trace_spans s join traces t using (trace_id)
      where t.occurred_at >= $1 and t.route = any($3::text[]) and s.depth = 1 and s.step is not null and ($2::text is null or t.uid = $2)
      group by s.step`,
    [start, uid ?? null, GUIDE_ROUTES],
  );
  return rows.sort((a, b) => stepOrder(a.step) - stepOrder(b.step));
}

export interface RouteStat {
  route: string;
  requests: number;
  p50: number | null;
  p95: number | null;
  errors: number;
}

/** Every kind of request the app makes, busiest first. New routes show up here by themselves. */
export async function routeStats(days: number): Promise<RouteStat[]> {
  const { start } = windows(days);
  return query<RouteStat>(
    `select route, count(*)::int as requests, count(*) filter (where status = 'error')::int as errors,
            percentile_cont(0.5) within group (order by ${READY}) filter (where status = 'ok') as p50,
            percentile_cont(0.95) within group (order by ${READY}) filter (where status = 'ok') as p95
       from traces where occurred_at >= $1 and route is not null group by route order by requests desc, route`,
    [start],
  );
}

export interface AnatomyRow {
  name: string;
  step: string;
  /** 2 for the second time a guide does the same thing: it is saved once with its text and again with the narration. */
  nth: number;
  start: number; // median offset from the request start, ms
  duration: number; // median duration, ms
  share: number; // share of generations that include this span
}

export interface Anatomy {
  total: number;
  rows: AnatomyRow[];
  n: number;
  /** Set when only this release's guides were used. */
  release: string | null;
}

/**
 * A typical guide that Claude wrote: median start and duration of each step span, so the
 * page can draw one representative waterfall (and show what runs in parallel). Uses only guides of
 * `release` once there are enough of them: the average of two ways of working is neither.
 */
export async function typicalGeneration(days: number, release: string | null = null): Promise<Anatomy> {
  const { start } = windows(days);
  const base = await one<{ n: number; total: number | null }>(
    `select count(*)::int as n, percentile_cont(0.5) within group (order by duration_ms) as total
       from traces where occurred_at >= $1 and ${GUIDE_TEXT} = 'new' and status = 'ok' and ($2::text is null or service_release = $2)`,
    [start, release],
  );
  if (release && (base?.n ?? 0) < MIN_PRIOR_SAMPLE) return typicalGeneration(days);
  if (!base?.n) return { total: 0, rows: [], n: 0, release };
  // Group text_to_speech / chat spans by step, not by model, so both tiers land on one row.
  const rows = await query<AnatomyRow>(
    `select min(x.name) as name, x.step, x.nth::int as nth,
            percentile_cont(0.5) within group (order by x.start_offset_ms) as start,
            percentile_cont(0.5) within group (order by x.duration_ms) as duration,
            count(distinct x.trace_id)::float8 / $2 as share
       from (select s.*, g.grp, row_number() over (partition by s.trace_id, g.grp order by s.start_offset_ms) as nth
               from trace_spans s join traces t using (trace_id) cross join lateral (select case when s.step in ('llm', 'tts') then s.step else s.name end as grp) g
              where t.occurred_at >= $1 and ${GUIDE_TEXT} = 'new' and t.status = 'ok' and s.depth = 1 and ($3::text is null or t.service_release = $3)) x
      group by x.step, x.grp, x.nth
     having count(distinct x.trace_id)::float8 / $2 >= 0.2
      order by start`,
    [start, base.n, release],
  );
  return { total: base.total ?? 0, rows, n: base.n, release };
}

/** The day each backend release served its first request. */
export const releaseDays = () =>
  query<{ name: string; day: string }>(
    `select service_release as name, to_char(min(occurred_at) at time zone 'UTC', 'YYYY-MM-DD') as day
       from traces where service_release is not null group by 1 order by 2`,
  );

export interface DailyLatency {
  day: string;
  p50: number | null;
  p95: number | null;
  requests: number;
  errors: number;
}

/** Per day: p50 / p95 of the guides that Claude wrote, plus request and error counts. */
export async function dailyLatency(days: number): Promise<DailyLatency[]> {
  const { start, end } = windows(days);
  return query<DailyLatency>(
    `with d as (select generate_series($1::timestamptz, $2::timestamptz - interval '24 hours', interval '24 hours') as day)
     select to_char(d.day at time zone 'UTC', 'YYYY-MM-DD') as day,
            percentile_cont(0.5) within group (order by ${READY}) filter (where ${GUIDE_TEXT} = 'new' and t.status = 'ok') as p50,
            percentile_cont(0.95) within group (order by ${READY}) filter (where ${GUIDE_TEXT} = 'new' and t.status = 'ok') as p95,
            count(t.trace_id)::int as requests,
            count(t.trace_id) filter (where t.status = 'error')::int as errors
       from d left join traces t on t.occurred_at >= d.day and t.occurred_at < d.day + interval '24 hours'
      group by d.day order by d.day`,
    [start, end],
  );
}

export interface FailureRow {
  step: string | null;
  name: string;
  error_type: string | null;
  message: string | null;
  count: number;
  last_at: Date;
  last_trace: string;
}

/** The most common failing spans (steps that failed, even when the guide was still returned). Someone who was turned away isn't one. */
export async function topFailures(days: number, limit = 6) {
  const { start } = windows(days);
  return query<FailureRow>(
    `select s.step, min(s.name) as name, s.attributes->>'error.type' as error_type, min(s.status_message) as message,
            count(*)::int as count, max(t.occurred_at) as last_at,
            (array_agg(t.trace_id order by t.occurred_at desc))[1] as last_trace
       from trace_spans s join traces t using (trace_id)
      where t.occurred_at >= $1 and s.status = 'error' and s.depth >= 1 and coalesce(t.status_code, 0) <> all($3::int[])
        and not exists (select 1 from trace_spans c where c.trace_id = s.trace_id and c.parent_span_id = s.span_id and c.status = 'error')
      group by s.step, s.attributes->>'error.type'
      order by count desc limit $2`,
    [start, limit, REJECTED_CODES],
  );
}

export interface TraceRow {
  trace_id: string;
  occurred_at: Date;
  name: string;
  route: string | null;
  status: 'ok' | 'error';
  status_code: number | null;
  duration_ms: number;
  uid: string | null;
  request_id: string | null;
  place_id: string | null;
  cache: 'hit' | 'miss' | 'along' | null;
  guide: GuideText | null;
  tier: string | null;
  model: string | null;
  span_count: number;
  error_count: number;
  service_revision: string | null;
  service_release: string | null;
  first_words_ms: number | null;
  photos_ms: number | null;
  first_audio_ms: number | null;
  complete_ms: number | null;
  /** Set once the person and the place are gone from it. */
  forgotten_at: Date | null;
  email: string | null;
  display_name: string | null;
  is_anonymous: boolean | null;
  cost: number | null;
}

const TRACE_COLS = `t.*, ${GUIDE_TEXT} as guide, u.email, u.display_name, u.is_anonymous,
  (select sum(e.cost_usd)::float8 from usage_events e where t.request_id is not null and e.request_id = t.request_id) as cost`;

/** Slowest successful requests, or the latest failed ones, in the window; optionally for one user. */
export async function slowTraces(days: number, opts: { uid?: string; errorsOnly?: boolean; limit?: number } = {}) {
  const { start } = windows(days);
  return query<TraceRow>(
    `select ${TRACE_COLS}
       from traces t left join app_users u on u.uid = t.uid
      where t.occurred_at >= $1 and ($2::text is null or t.uid = $2) and (t.status = 'error') = $3
      order by ${opts.errorsOnly ? 't.occurred_at desc' : 't.duration_ms desc'} limit $4`,
    [start, opts.uid ?? null, Boolean(opts.errorsOnly), opts.limit ?? 12],
  );
}

export interface SpanRow {
  span_id: string;
  parent_span_id: string | null;
  name: string;
  kind: string;
  step: string | null;
  depth: number;
  start_offset_ms: number;
  duration_ms: number;
  status: 'ok' | 'error' | 'unset';
  status_message: string | null;
  attributes: Record<string, unknown>;
  events: { name: string; offsetMs: number; attributes: Record<string, unknown> }[];
}

export const getTrace = (id: string) =>
  one<TraceRow>(`select ${TRACE_COLS} from traces t left join app_users u on u.uid = t.uid where t.trace_id = $1`, [id]);

/** Spans in tree order (each parent followed by its children), for the waterfall. */
export async function traceSpans(id: string): Promise<SpanRow[]> {
  const rows = await query<SpanRow>(`select * from trace_spans where trace_id = $1 order by start_offset_ms, depth`, [id]);
  const children = new Map<string | null, SpanRow[]>();
  for (const r of rows) {
    const key = r.parent_span_id && rows.some((p) => p.span_id === r.parent_span_id) ? r.parent_span_id : null;
    children.set(key, [...(children.get(key) ?? []), r]);
  }
  const out: SpanRow[] = [];
  const walk = (parent: string | null) => {
    for (const r of children.get(parent) ?? []) {
      out.push(r);
      walk(r.span_id);
    }
  };
  walk(null);
  return out;
}

export const traceCost = (requestId: string) =>
  query<{ provider: string; model: string; operation: string; cost_usd: number; input_tokens: number; output_tokens: number; characters: number }>(
    `select provider, model, operation, cost_usd::float8, input_tokens, output_tokens, characters
       from usage_events where request_id = $1 order by occurred_at`,
    [requestId],
  );

/** Per-user latency figures for the user detail page. */
export async function userPerf(uid: string, days = 30) {
  const { start } = windows(days);
  return (await one<{ requests: number; errors: number; p50: number | null; p95: number | null }>(
    `select count(*)::int as requests, count(*) filter (where status = 'error')::int as errors,
            percentile_cont(0.5) within group (order by ${READY}) filter (where ${GUIDE_TEXT} = 'new' and status = 'ok') as p50,
            percentile_cont(0.95) within group (order by ${READY}) filter (where ${GUIDE_TEXT} = 'new' and status = 'ok') as p95
       from traces where uid = $1 and occurred_at >= $2`,
    [uid, start],
  ))!;
}

/** Who made a request, for one without a user. Requests that say where someone is leave out who it was, on purpose. */
export const nobodyLabel = (t: Pick<TraceRow, 'uid' | 'status_code' | 'forgotten_at'>) =>
  t.uid === 'deleted' ? 'Deleted account' : t.status_code === 401 ? 'Not signed in' : t.forgotten_at ? `Forgotten after ${TRACE_MEMORY_DAYS} days` : 'Not recorded';

export const hasTraces = async () => Boolean(await one('select 1 from traces limit 1'));
