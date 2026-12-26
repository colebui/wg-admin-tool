// Everyone's tokens for the demo dataset, worked out from the usage, traces and jobs it already has, so the
// Tokens page says the same as the others. The price list is World Guide's own.
import type { Pool, PoolClient } from 'pg';
import { FREE_CALLS } from '../src/lib/limits';
import { replaceTokenPrices, upsertTokenMonths, type ApiTokenMonth } from '../src/lib/worldguide';
import { helpers, rng, type UsageRow } from './usage-gen';

const DAY = 86_400_000;
/** What everyone may use up a month: $20. */
export const LIMIT = 2_000;

/** In the words of World Guide's own list (functions/src/tokens.ts there). */
const google = (action: string, label: string, usd: number) =>
  ({ action, label, tokens: Math.max(1, Math.round(usd * 100)), usd, basis: 'Google’s list price. None while its free calls last.' });
const PRICES = [
  { action: 'guide', label: 'New guide', tokens: 17, basis: 'Text and web search 7 cents, voice 9, Google up to 2.' },
  { action: 'famous_guide', label: 'New guide, famous place', tokens: 38, basis: 'Text and web search 8 to 9 cents, voice 27, Google up to 2.' },
  { action: 'ready_guide', label: 'New guide, text from a batch', tokens: 11, basis: 'Voice 9 cents, Google up to 2. A batch paid for the text.' },
  { action: 'famous_ready_guide', label: 'New guide, famous place, text from a batch', tokens: 29, basis: 'Voice 27 cents, Google up to 2. A batch paid for the text.' },
  { action: 'area_search', label: 'Hot places and events in a new area', tokens: 170, basis: 'Up to seven searches by Claude. Only those that ran count.' },
  { action: 'venue_search', label: 'What’s on at one venue', tokens: 12, basis: 'Claude’s search 10 cents, Google’s details up to 2.' },
  { action: 'trip_plan', label: 'Trip planner reply', tokens: 1, basis: 'Real replies cost 0.9 to 1.1 cents.' },
  google('map_pins', 'Places on the map', 0.032),
  google('popular_places', 'Popular places in Discover', 0.035),
  google('place_search', 'Place search', 0.032),
  google('transit_route', 'Public transport route', 0.005),
  google('walk_nearby', 'Places around Walk mode', 0.035),
];
const TOKENS = Object.fromEntries(PRICES.map((p) => [p.action, p.tokens])) as Record<string, number>;
/** The backend doesn't say on which day someone had these. Other records say where they happened. */
const WHERE_SOMEONE_WAS = new Set(['area_search', 'venue_search', 'walk_nearby']);

const monthOf = (at: Date) => at.toISOString().slice(0, 7);
type Call = Pick<UsageRow, 'uid' | 'at' | 'operation' | 'requestId' | 'tier' | 'cost'>;

/** What a request was, from the calls it paid for. */
function actionOf(calls: Pick<Call, 'operation' | 'tier'>[]): string {
  if (!calls.some((c) => c.operation === 'tts' || c.operation === 'place_content')) return calls[0]!.operation === 'itinerary_chat' ? 'trip_plan' : calls[0]!.operation;
  const famous = calls.some((c) => c.tier === 'premium') ? 'famous_' : '';
  return calls.some((c) => c.operation === 'place_content') ? `${famous}guide` : `${famous}ready_guide`;
}

/** Calls that belong together, in the order things happened. The small ones behind the map each stand alone. */
function requestsOf<T extends Call>(calls: T[]): T[][] {
  const groups = new Map<string, T[]>();
  calls.forEach((c, i) => {
    const key = c.requestId ?? `#${i}`;
    groups.set(key, [...(groups.get(key) ?? []), c]);
  });
  return [...groups.values()].sort((a, b) => a[0]!.at.getTime() - b[0]!.at.getTime());
}

/** One person has a higher limit, since they ran into the usual one. */
export const RAISED = { limit: 4_000, daysAgo: 20 };
export const limitIn = (month: string, raised: boolean, now: number) => (raised && month >= monthOf(new Date(now - RAISED.daysAgo * DAY)) ? RAISED.limit : LIMIT);

/**
 * Nobody gets past their limit: what would be too much for someone is asked for by somebody else, so everything
 * else about the demo stays as it is. Two people a month get as far as the limit, one comes close, and the
 * others stop somewhere before it. Returns who uses the app most, and got the higher limit for it.
 *
 * `people` are the accounts that belong to one person, who has one limit for all of them. They only keep what they have.
 */
export function keepWithinLimits(rows: UsageRow[], users: { uid: string; joined: number }[], now: number, people: string[][] = []): string {
  const own = helpers(rng(20261227));
  const owner = new Map(people.flatMap((uids) => uids.map((uid) => [uid, uids[0]!])));
  const whose = (uid: string) => owner.get(uid) ?? uid;
  const requests = requestsOf(rows).map((calls) => ({ calls, at: calls[0]!.at, month: monthOf(calls[0]!.at), tokens: TOKENS[actionOf(calls)] ?? 0 }));
  const most = (of: typeof requests) => {
    const sums = new Map<string, number>();
    for (const r of of) sums.set(r.calls[0]!.uid, (sums.get(r.calls[0]!.uid) ?? 0) + r.tokens);
    return [...sums].sort((a, b) => b[1] - a[1]).map(([uid]) => uid);
  };
  const heaviest = most(requests)[0]!;
  for (const month of new Set(requests.map((r) => r.month))) {
    const inMonth = requests.filter((r) => r.month === month);
    const ranked = most(inMonth);
    const limit = (uid: string) => limitIn(month, uid === heaviest, now);
    const [first, second, third] = ranked.filter((uid) => limit(uid) === LIMIT && !owner.has(uid));
    const goesAllTheWay = [first, second];
    const stop = new Map(users.map((u) => [u.uid, goesAllTheWay.includes(u.uid) ? LIMIT : limit(u.uid) * (u.uid === third ? 0.87 : own.between(0.35, 0.75))]));
    for (const uid of owner.values()) stop.set(uid, LIMIT * 0.7);
    const used = new Map<string, number>();
    // Like the backend, which lets a guide start when there is enough for an ordinary one. A famous place then takes more.
    const hasRoom = (uid: string, tokens: number) => (used.get(whose(uid)) ?? 0) + Math.min(tokens, TOKENS.guide!) <= (stop.get(whose(uid)) ?? Infinity);
    for (const r of inMonth) {
      let uid = r.calls[0]!.uid;
      if (!hasRoom(uid, r.tokens)) {
        const others = users.filter((u) => u.joined * DAY > now - r.at.getTime() && hasRoom(u.uid, r.tokens) && !goesAllTheWay.includes(u.uid));
        uid = others.length ? own.pick(others).uid : uid;
        for (const c of r.calls) c.uid = uid;
      }
      used.set(whose(uid), (used.get(whose(uid)) ?? 0) + r.tokens);
    }
  }
  return heaviest;
}

/** The price list, and what everyone used in the months that the demo has traces for. Returns how many rows that are. */
export async function seedTokens(db: Pool | PoolClient, { now = Date.now(), raised = '' } = {}) {
  await replaceTokenPrices(db, PRICES.map((p) => ({ usd: p.tokens / 100, ...p })), { version: '2026-12-26', usdPerToken: 0.01, limit: { tokens: LIMIT, usd: LIMIT / 100 } });
  const own = helpers(rng(20261228));
  const { rows: spans } = await db.query<{ since: Date | null }>('select min(occurred_at) as since from traces');
  const since = spans[0]!.since ?? new Date(now);
  const first = monthOf(new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + (since.getUTCDate() > 3 ? 1 : 0), 1)));
  const start = new Date(`${first}-01T00:00:00Z`);

  const months = new Map<string, ApiTokenMonth & { days: Record<string, number>; actions: NonNullable<ApiTokenMonth['actions']> }>();
  const count = (uid: string, at: Date, action: string, what: { new?: number; saved?: number; tokens?: number; costUsd?: number; savedUsd?: number }) => {
    const month = monthOf(at);
    if (month < first || at.getTime() > now) return;
    const row = months.get(`${month}_${uid}`) ?? { uid, month, used: 0, limit: limitIn(month, uid === raised, now), costUsd: 0, savedUsd: 0, limitReachedAt: null, updatedAt: null, days: {}, actions: {} };
    months.set(`${month}_${uid}`, row);
    const a = (row.actions[action] ??= { new: 0, saved: 0, tokens: 0, costUsd: 0, savedUsd: 0 });
    for (const [k, n] of Object.entries(what) as [keyof typeof what, number][]) a[k] = Math.round((a[k]! + n) * 1e6) / 1e6;
    row.costUsd = Math.round((row.costUsd! + (what.costUsd ?? 0)) * 1e6) / 1e6;
    row.savedUsd = Math.round((row.savedUsd! + (what.savedUsd ?? 0)) * 1e6) / 1e6;
    row.used = Math.max(Object.values(row.actions).reduce((n, x) => n + x.tokens!, 0), row.costUsd * 100);
    if (!row.limitReachedAt && row.limit - row.used < TOKENS.guide!) row.limitReachedAt = at.toISOString(); // the next guide was refused
    if (WHERE_SOMEONE_WAS.has(action)) return;
    const day = at.toISOString().slice(0, 10);
    if (what.tokens) row.days[day] = (row.days[day] ?? 0) + what.tokens;
    if (!row.updatedAt || at.toISOString() > row.updatedAt) row.updatedAt = at.toISOString();
  };

  // ---- What people paid for with tokens. Google counts once its free calls of the month are used up. ----
  const { rows: calls } = await db.query<Call & { model: string; provider: string; placeId: string | null }>(
    `select uid, occurred_at as at, provider, model, operation, request_id as "requestId", tier, cost_usd::float8 as cost, place_id as "placeId"
       from usage_events where occurred_at >= $1 and uid <> 'deleted' order by occurred_at, id`,
    [start],
  );
  const asked = new Map<string, number>();
  for (const c of calls) {
    if (c.provider !== 'google') continue;
    const key = `${monthOf(c.at)} ${c.model}`;
    asked.set(key, (asked.get(key) ?? 0) + 1);
    if (asked.get(key)! <= (FREE_CALLS[c.model.split('-').at(-1) as keyof typeof FREE_CALLS] ?? 0)) c.cost = 0;
  }
  const { rows: people } = await db.query<{ uid: string; since: Date; theirs: string[] }>(
    `select uid, created_at as since, array(select o.uid from app_users o where o.uid = u.uid or o.person = u.person) as theirs from app_users u where not auth_deleted order by uid`,
  );
  /** A person who has enough left for it. */
  const someone = (at: Date, room = 0) => {
    const used = (uids: string[]) => uids.reduce((n, uid) => n + (months.get(`${monthOf(at)}_${uid}`)?.used ?? 0), 0);
    const able = people.filter((p) => p.since <= at && used(p.theirs) + room < LIMIT * 0.9);
    return own.pick(able.length ? able : people).uid;
  };
  const small = new Set(['map_pins', 'place_search', 'popular_places', 'walk_nearby', 'transit_route']);
  for (const request of requestsOf(calls)) {
    const [{ uid, at }, action] = [request[0]!, actionOf(request)];
    const cost = request.reduce((n, c) => n + c.cost, 0);
    if (uid === 'system' ? action === 'walk_nearby' : TOKENS[action] !== undefined) {
      count(uid === 'system' ? someone(at) : uid, at, action, { new: 1, tokens: small.has(action) && !cost ? 0 : TOKENS[action], costUsd: cost });
    }
  }

  // ---- Guides that were there already, and what each would have cost. ----
  const famous = new Set(calls.filter((c) => c.tier === 'premium').map((c) => c.placeId));
  const { rows: opened } = await db.query<{ uid: string; at: Date; placeId: string | null }>(
    `select uid, occurred_at as at, place_id as "placeId" from traces where cache = 'hit' and uid is not null and uid <> 'deleted' and occurred_at >= $1 order by occurred_at, trace_id`,
    [start],
  );
  for (const o of opened) {
    const action = famous.has(o.placeId) ? 'famous_guide' : 'guide';
    count(o.uid, o.at, action, { saved: 1, savedUsd: TOKENS[action]! / 100 });
  }

  // ---- Looking an area up is paid by whoever opens it first that week. For everyone after them it's there. ----
  const { rows: jobs } = await db.query<{ job: string; at: Date; cost: number }>(
    `select job, occurred_at as at, cost_usd::float8 as cost from job_runs where job <> 'area' and occurred_at >= $1 order by occurred_at, id`,
    [start],
  );
  const areas = jobs.filter((j) => j.job === 'events');
  const areaCost = jobs.filter((j) => j.job !== 'venue_events').reduce((n, j) => n + j.cost, 0) / Math.max(1, areas.length);
  for (const { at } of areas) count(someone(at, TOKENS.area_search), at, 'area_search', { new: 1, tokens: TOKENS.area_search, costUsd: areaCost });
  for (const { at, cost } of jobs.filter((j) => j.job === 'venue_events')) {
    count(someone(at, TOKENS.venue_search), at, 'venue_search', { new: 1, tokens: TOKENS.venue_search, costUsd: cost });
    for (let i = own.int(0, 4); i > 0; i--) count(someone(at), new Date(Math.min(now, at.getTime() + own.int(1, 72) * 3_600_000)), 'venue_search', { saved: 1, savedUsd: TOKENS.venue_search! / 100 });
  }
  const active = new Map(opened.filter((o) => areas.length && o.at >= areas[0]!.at).map((o) => [`${o.uid} ${o.at.toISOString().slice(0, 10)}`, o]));
  for (const { uid, at } of active.values()) if (own.rand() < 0.2) count(uid, at, 'area_search', { saved: 1, savedUsd: TOKENS.area_search! / 100 });

  return upsertTokenMonths(db, [...months.values()]);
}
