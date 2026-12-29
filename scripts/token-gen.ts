// Everyone's tokens for the demo dataset, worked out from the usage, traces and jobs it already has, so the
// Tokens page says the same as the others. Plans, packs and prices are World Guide's own.
import type { Pool, PoolClient } from 'pg';
import { num } from '../src/lib/format';
import { FREE_CALLS } from '../src/lib/limits';
import type { Plan } from '../src/lib/settings';
import { replaceTokenPrices, upsertTokenMonths, type ApiTokenMonth } from '../src/lib/worldguide';
import { helpers, rng, type UsageRow } from './usage-gen';

const DAY = 86_400_000;

// In the words and numbers of its functions/src/plans.ts and tokens.ts.
const START_TOKENS = 250;
export const PLANS = {
  free: { name: 'No plan', tokens: 50, usd: 0 },
  plus: { name: 'World Guide Plus', tokens: 400, usd: 4.99 },
  pro: { name: 'World Guide Pro', tokens: 800, usd: 9.99 },
} as const satisfies Record<Plan, object>;
const pack = (tokens: number, usd: number) => ({ product: `worldguide.tokens.${tokens}`, name: `${num(tokens)} tokens`, tokens, usd });
const PACKS = [pack(200, 2.99), pack(500, 6.99), pack(1_200, 14.99)] as const;

const google = (action: string, label: string, usd: number) =>
  ({ action, label, tokens: Math.max(1, Math.round(usd * 100)), usd, basis: 'Google’s list price. With a plan, none while calls are free.' });
const PRICES = [
  { action: 'guide', label: 'New guide', tokens: 17, basis: 'Text and web search 7 cents, voice 9, Google up to 2.' },
  { action: 'famous_guide', label: 'New guide, famous place', tokens: 38, basis: 'Text and web search 8 to 9 cents, voice 27, Google up to 2.' },
  { action: 'ready_guide', label: 'New guide, text from a batch', tokens: 11, basis: 'Voice 9 cents, Google up to 2. A batch paid for the text.' },
  { action: 'famous_ready_guide', label: 'New guide, famous place, text from a batch', tokens: 29, basis: 'Voice 27 cents, Google up to 2. A batch paid for the text.' },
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
const WHERE_SOMEONE_WAS = new Set(['venue_search', 'walk_nearby']);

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

/** What one person has: this month's tokens, and those that never run out. */
interface Purse {
  limit: number;
  /** The day of the month on which they pay for their plan. Without one, everyone's month begins on the 1st. */
  day: number;
  /** When the month began, and what was used of it since. */
  since: number;
  used: number;
  extra: number;
}
/** When the month that `at` is in began. `next` months later is when that one does. */
function began(at: number, day: number, next = 0): number {
  const d = new Date(at);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - (d.getUTCDate() < day ? 1 : 0) + next, day);
}
const purseOf = (plan: Plan, at: number, joined = at): Purse => {
  const day = plan === 'free' ? 1 : Math.min(28, new Date(joined).getUTCDate()); // every month has a 28th
  return { limit: PLANS[plan].tokens, day, since: began(at, day), used: 0, extra: START_TOKENS };
};
const leftOf = (p: Purse) => Math.max(0, p.limit - p.used) + p.extra;

/** Takes the month's tokens first. False when there are too few. A famous place can take more than there are, and that's the month's. */
function take(p: Purse, at: number, tokens: number): boolean {
  const since = began(at, p.day);
  if (since !== p.since) Object.assign(p, { since, used: 0 });
  if (leftOf(p) < Math.min(tokens, TOKENS.guide!)) return false;
  const extra = Math.min(p.extra, Math.max(0, tokens - Math.max(0, p.limit - p.used)));
  p.extra -= extra;
  p.used += tokens - extra;
  return true;
}

/** What happened to everyone's tokens. */
export interface Spending {
  /** The usage that people had enough tokens for. */
  rows: UsageRow[];
  /** What everyone has now, by account. The accounts of one person have the same purse. */
  purses: Map<string, Purse>;
  /** When someone first had too few in a month, by month and account. */
  ranOut: Map<string, Date>;
  /** Packs that people bought when they ran out. */
  bought: { uid: string; at: Date; product: string; tokens: number }[];
  /** Whoever wants the most got a number of their own, and what their plan gave them before. */
  raised: { uid: string; before: number };
}
/** That number, and how many days ago it was. */
export const RAISED = { tokens: 2_000, daysAgo: 20 };

type Someone = { uid: string; joined: number; plan: Plan };

/**
 * Goes through what people ask for in the order it happened, and leaves out what they had too few tokens for.
 * `people`: the accounts that belong to one person. `usual`: the ones who may buy packs, or get a number of their own.
 */
export function spendTokens(rows: UsageRow[], users: Someone[], now: number, { people = [], usual = users }: { people?: string[][]; usual?: Someone[] } = {}): Spending {
  const requests = requestsOf(rows).map((calls) => ({ calls, uid: calls[0]!.uid, at: calls[0]!.at.getTime(), tokens: TOKENS[actionOf(calls)] ?? 0 }));
  const wanted = new Map<string, number>();
  for (const { uid, at, tokens } of requests) if (at > now - 45 * DAY) wanted.set(uid, (wanted.get(uid) ?? 0) + tokens);
  const keen = (some: Someone[], share = (u: Someone) => (wanted.get(u.uid) ?? 0) / PLANS[u.plan].tokens) => some.toSorted((a, b) => share(b) - share(a));
  const [paying, free] = [usual.filter((u) => u.plan !== 'free'), usual.filter((u) => u.plan === 'free')];
  const most = keen(paying, (u) => wanted.get(u.uid) ?? 0)[0]!;
  const [first, second] = keen(paying.filter((u) => u !== most));
  const packs = new Map<string | undefined, (typeof PACKS)[number]>([[first?.uid, PACKS[2]], [second?.uid, PACKS[1]], [keen(free)[0]?.uid, PACKS[0]]]);

  const start = requests[0]?.at ?? now;
  const purses = new Map<string, Purse>();
  for (const u of users) {
    const theirs = people.find((uids) => uids.includes(u.uid))?.find((uid) => purses.has(uid));
    purses.set(u.uid, purses.get(theirs ?? '') ?? purseOf(u.plan, start, now - u.joined * DAY));
  }
  const spent: Spending = { rows: [], purses, ranOut: new Map(), bought: [], raised: { uid: most.uid, before: PLANS[most.plan].tokens } };
  for (const { calls, uid, at, tokens } of requests) {
    const purse = purses.get(uid)!;
    if (uid === most.uid && at > now - RAISED.daysAgo * DAY) purse.limit = RAISED.tokens;
    let isEnough = take(purse, at, tokens);
    if (!isEnough) {
      const month = `${monthOf(new Date(at))} ${uid}`;
      if (!spent.ranOut.has(month)) spent.ranOut.set(month, new Date(at));
      const buys = spent.bought.filter((b) => b.uid === uid).length < 2 && packs.get(uid);
      if (buys) {
        purse.extra += buys.tokens;
        spent.bought.push({ uid, at: new Date(at), product: buys.product, tokens: buys.tokens });
        isEnough = take(purse, at, tokens);
      }
    }
    if (isEnough) spent.rows.push(...calls);
  }
  for (const purse of purses.values()) take(purse, now, 0); // a new month may have begun since
  return spent;
}

/** The price list, and what everyone used in the months that the demo has traces for. Returns how many rows that are. */
export async function seedTokens(db: Pool | PoolClient, { purses, ranOut }: Pick<Spending, 'purses' | 'ranOut'>, now = Date.now()) {
  await replaceTokenPrices(db, PRICES.map((p) => ({ usd: p.tokens / 100, ...p })), {
    version: '2026-12-29', usdPerToken: 0.01, startTokens: START_TOKENS, plans: Object.entries(PLANS).map(([plan, offer]) => ({ plan, ...offer })), packs: PACKS,
  });
  const own = helpers(rng(20261228));
  const { rows: spans } = await db.query<{ since: Date | null }>('select min(occurred_at) as since from traces');
  const since = spans[0]!.since ?? new Date(now);
  const first = monthOf(new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + (since.getUTCDate() > 3 ? 1 : 0), 1)));
  const start = new Date(`${first}-01T00:00:00Z`);

  const months = new Map<string, ApiTokenMonth & { days: Record<string, number>; actions: NonNullable<ApiTokenMonth['actions']> }>();
  const count = (uid: string, at: Date, action: string, what: { new?: number; saved?: number; tokens?: number; costUsd?: number; savedUsd?: number }) => {
    const month = monthOf(at);
    if (month < first || at.getTime() > now) return;
    const row = months.get(`${month}_${uid}`) ?? { uid, month, used: 0, costUsd: 0, savedUsd: 0, limitReachedAt: ranOut.get(`${month} ${uid}`)?.toISOString() ?? null, updatedAt: null, days: {}, actions: {} };
    months.set(`${month}_${uid}`, row);
    const a = (row.actions[action] ??= { new: 0, saved: 0, tokens: 0, costUsd: 0, savedUsd: 0 });
    for (const [k, n] of Object.entries(what) as [keyof typeof what, number][]) a[k] = Math.round((a[k]! + n) * 1e6) / 1e6;
    row.costUsd = Math.round((row.costUsd! + (what.costUsd ?? 0)) * 1e6) / 1e6;
    row.savedUsd = Math.round((row.savedUsd! + (what.savedUsd ?? 0)) * 1e6) / 1e6;
    row.used += what.tokens ?? 0;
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
  const { rows: subscribers } = await db.query<{ uid: string; since: Date }>(`select uid, created_at as since from app_users where plan <> 'free' and not auth_deleted order by uid`);
  /** Whoever asked for something that the backend keeps without a name: someone with a plan, and with enough tokens left if it takes any. */
  const someone = (at: Date, tokens = 0) => {
    const able = subscribers.filter(({ uid, since }) => since <= at && leftOf(purses.get(uid)!) >= tokens * 3);
    const { uid } = own.pick(able.length ? able : subscribers);
    const purse = purses.get(uid)!;
    if (tokens && at.getTime() >= purse.since) take(purse, now, tokens);
    return uid;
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

  // ---- What's on at one venue, for whoever asks first that week. For everyone after them it's there. ----
  const { rows: venues } = await db.query<{ at: Date; cost: number }>(
    `select occurred_at as at, cost_usd::float8 as cost from job_runs where job = 'venue_events' and occurred_at >= $1 order by occurred_at, id`,
    [start],
  );
  for (const { at, cost } of venues) {
    count(someone(at, TOKENS.venue_search), at, 'venue_search', { new: 1, tokens: TOKENS.venue_search, costUsd: cost });
    for (let i = own.int(0, 4); i > 0; i--) count(someone(at), new Date(Math.min(now, at.getTime() + own.int(1, 72) * 3_600_000)), 'venue_search', { saved: 1, savedUsd: TOKENS.venue_search! / 100 });
  }
  return upsertTokenMonths(db, [...months.values()]);
}

/** Where everyone stands now. Whoever never asked for anything still has what they got. */
export async function seedStandings(db: Pool | PoolClient, purses: Spending['purses'], now = Date.now()) {
  const { rows } = await db.query<{ uid: string; plan: Plan }>('select uid, plan from app_users where not auth_deleted');
  const all = rows.map(({ uid, plan }) => ({ uid, ...(purses.get(uid) ?? purseOf(plan, now)) }));
  await db.query(
    `update app_users u set tokens_used = s.used, tokens_limit = s.most, tokens_extra = s.extra, tokens_resets_at = s.over
       from unnest($1::text[], $2::numeric[], $3::numeric[], $4::numeric[], $5::timestamptz[]) as s(uid, used, most, extra, over) where u.uid = s.uid`,
    [all.map((p) => p.uid), all.map((p) => p.used), all.map((p) => p.limit), all.map((p) => p.extra), all.map((p) => new Date(began(p.since, p.day, 1)))],
  );
}
