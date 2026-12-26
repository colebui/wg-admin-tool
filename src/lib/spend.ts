import { one, query } from './db';
import type { PersonInfo } from './people';
import { NOT_PEOPLE, PROVIDERS } from './providers';
import { containing } from './text';
import { PERSON_MONTHS } from './token-use';

export const RANGES = { '7d': 7, '30d': 30, '90d': 90 } as const;
export type RangeKey = keyof typeof RANGES;
export const parseRange = (v: string | undefined): RangeKey => (v && Object.hasOwn(RANGES, v) ? (v as RangeKey) : '30d');
/** The date range control's options, each leading to the same page with another range. */
export const rangeOptions = (href: (k: RangeKey) => string) => (Object.keys(RANGES) as RangeKey[]).map((k) => ({ value: k, label: `${RANGES[k]} days`, href: href(k) }));

/**
 * The last `days` days as every figure and chart counts them: whole UTC days, today included. The window
 * before it stops at this time of day, so a day that isn't over yet is never held against a full one.
 */
export function windows(days: number, now = new Date()) {
  const length = days * 86_400_000;
  const end = new Date(now);
  end.setUTCHours(24, 0, 0, 0);
  const start = new Date(end.getTime() - length);
  return { start, end, prevStart: new Date(start.getTime() - length), prevEnd: new Date(now.getTime() - length) };
}

/**
 * SQL: a call that only a new guide needs, for its text or its narration. A text that was written ahead costs
 * nothing here, so its guide has just the second. Whatever else has the same request id is part of what the
 * guide cost, such as looking the place up. Trip plans, events and trends are paid calls too, but not a guide's.
 */
export const FOR_A_GUIDE = `operation in ('place_content', 'tts')`;

/** SQL list of the uids that are not people ("deleted", "system"). Constants from this repo, never input. */
const NOT_PEOPLE_SQL = NOT_PEOPLE.map((u) => `'${u}'`).join(', ');

export interface SpendSummary {
  cost: number;
  prevCost: number;
  /** The part of `cost` that none of the active users caused: background work, and accounts deleted since. */
  systemCost: number;
  prevSystemCost: number;
  /** The part of `cost` that made `guides`: the text, the narration and looking the place up. */
  guideCost: number;
  prevGuideCost: number;
  activeUsers: number;
  prevActiveUsers: number;
  guides: number;
  prevGuides: number;
  inputTokens: number;
  outputTokens: number;
  characters: number;
}

export async function spendSummary(days: number): Promise<SpendSummary> {
  const { start, end, prevStart, prevEnd } = windows(days);
  const row = await one<SpendSummary>(
    `with guides as (
       select distinct request_id from usage_events where occurred_at >= $1 and occurred_at < $3 and ${FOR_A_GUIDE}
     )
     select
       coalesce(sum(cost_usd) filter (where occurred_at >= $2), 0)::float8 as "cost",
       coalesce(sum(cost_usd) filter (where occurred_at < $4), 0)::float8 as "prevCost",
       coalesce(sum(cost_usd) filter (where occurred_at >= $2 and uid in (${NOT_PEOPLE_SQL})), 0)::float8 as "systemCost",
       coalesce(sum(cost_usd) filter (where occurred_at < $4 and uid in (${NOT_PEOPLE_SQL})), 0)::float8 as "prevSystemCost",
       coalesce(sum(cost_usd) filter (where occurred_at >= $2 and request_id in (select request_id from guides)), 0)::float8 as "guideCost",
       coalesce(sum(cost_usd) filter (where occurred_at < $4 and request_id in (select request_id from guides)), 0)::float8 as "prevGuideCost",
       count(distinct uid) filter (where occurred_at >= $2 and uid not in (${NOT_PEOPLE_SQL}))::int as "activeUsers",
       count(distinct uid) filter (where occurred_at < $4 and uid not in (${NOT_PEOPLE_SQL}))::int as "prevActiveUsers",
       count(distinct request_id) filter (where occurred_at >= $2 and ${FOR_A_GUIDE})::int as "guides",
       count(distinct request_id) filter (where occurred_at < $4 and ${FOR_A_GUIDE})::int as "prevGuides",
       coalesce(sum(input_tokens) filter (where occurred_at >= $2), 0)::int8 as "inputTokens",
       coalesce(sum(output_tokens) filter (where occurred_at >= $2), 0)::int8 as "outputTokens",
       coalesce(sum(characters) filter (where occurred_at >= $2), 0)::int8 as "characters"
     from usage_events where occurred_at >= $1 and occurred_at < $3`,
    [prevStart, start, end, prevEnd],
  );
  return row!;
}

export type DailyPoint = {
  day: string; // YYYY-MM-DD
  openai: number;
  elevenlabs: number;
  google: number;
  anthropic: number;
  /** Every provider without its own chart color. */
  other: number;
  total: number;
};

/** One point per UTC day. Steps of 24 hours, because "1 day" is 23 or 25 of them when the database's own time zone changes its clocks. */
export async function dailySpend(days: number, uid?: string): Promise<DailyPoint[]> {
  const { start, end } = windows(days);
  return query<DailyPoint>(
    `with d as (select generate_series($1::timestamptz, $2::timestamptz - interval '24 hours', interval '24 hours') as day)
     select to_char(d.day at time zone 'UTC', 'YYYY-MM-DD') as day,
            coalesce(sum(e.cost_usd) filter (where e.provider = 'openai'), 0)::float8 as openai,
            coalesce(sum(e.cost_usd) filter (where e.provider = 'elevenlabs'), 0)::float8 as elevenlabs,
            coalesce(sum(e.cost_usd) filter (where e.provider = 'google'), 0)::float8 as google,
            coalesce(sum(e.cost_usd) filter (where e.provider = 'anthropic'), 0)::float8 as anthropic,
            coalesce(sum(e.cost_usd) filter (where e.provider <> all($4::text[])), 0)::float8 as other,
            coalesce(sum(e.cost_usd), 0)::float8 as total
       from d left join usage_events e
         on e.occurred_at >= d.day and e.occurred_at < d.day + interval '24 hours'
        and ($3::text is null or e.uid = $3)
      group by d.day order by d.day`,
    [start, end, uid ?? null, [...PROVIDERS]],
  );
}

export interface ModelBreakdown {
  provider: string;
  model: string;
  operation: string;
  cost: number;
  calls: number;
  input_tokens: number;
  output_tokens: number;
  characters: number;
  requests: number;
}

export async function byModel(days: number, uid?: string): Promise<ModelBreakdown[]> {
  const { start, end } = windows(days);
  return query<ModelBreakdown>(
    `select provider, model, operation, sum(cost_usd)::float8 as cost, count(*)::int as calls,
            sum(input_tokens)::int8 as input_tokens, sum(output_tokens)::int8 as output_tokens,
            sum(characters)::int8 as characters, sum(requests)::int8 as requests
       from usage_events where occurred_at >= $1 and occurred_at < $2 and ($3::text is null or uid = $3)
      group by provider, model, operation order by cost desc`,
    [start, end, uid ?? null],
  );
}

export interface UserSpendRow {
  uid: string;
  email: string | null;
  display_name: string | null;
  plan: string;
  is_anonymous: boolean;
  auth_deleted: boolean;
  cost: number;
  guides: number;
  last_at: Date | null;
  /** This month's tokens, with all accounts of the same person. Null for someone who hasn't used any yet. */
  tokens: number | null;
  token_limit: number | null;
  token_reached_at: Date | null;
}

export async function topUsers(days: number, opts: { q?: string; idOnly?: boolean; limit?: number; sort?: 'cost' | 'recent' } = {}) {
  const { start, end } = windows(days);
  const params: unknown[] = [start, end];
  let where = '';
  if (opts.q) {
    params.push(containing(opts.q));
    const p = `$${params.length}`;
    where = opts.idOnly ? `where u.uid ilike ${p}` : `where (u.email ilike ${p} or u.display_name ilike ${p} or u.uid ilike ${p})`;
  }
  params.push(opts.limit ?? 50);
  return query<UserSpendRow>(
    `select u.uid, u.email, u.display_name, u.plan, u.is_anonymous, u.auth_deleted,
            coalesce(s.cost, 0)::float8 as cost, coalesce(s.guides, 0)::int as guides, s.last_at,
            t.used as tokens, t."limit" as token_limit, t."reachedAt" as token_reached_at
       from app_users u
       left join (
         select uid, sum(cost_usd) as cost, count(distinct request_id) filter (where ${FOR_A_GUIDE}) as guides,
                max(occurred_at) as last_at
           from usage_events where occurred_at >= $1 and occurred_at < $2 group by uid
       ) s on s.uid = u.uid
       left join ${PERSON_MONTHS} t on t.owner = coalesce(u.person, u.uid) and t.month = to_char(now() at time zone 'UTC', 'YYYY-MM')
       ${where}
      order by ${opts.sort === 'recent' ? 's.last_at desc nulls last' : 'cost desc, u.uid'}
      limit $${params.length}`,
    params,
  );
}

export interface AppUserRow {
  uid: string;
  email: string | null;
  display_name: string | null;
  providers: string[];
  is_anonymous: boolean;
  auth_deleted: boolean;
  plan: 'free' | 'subscriber';
  used_days: string[];
  last_sign_in_at: Date | null;
  created_at: Date | null;
  synced_at: Date;
}

export const getAppUser = (uid: string) => one<AppUserRow>('select * from app_users where uid = $1', [uid]);

/** The other accounts of the same person, the newest first. */
export const otherAccounts = (uid: string) =>
  query<PersonInfo & { created_at: Date | null }>(
    `select o.uid, o.email, o.display_name, o.is_anonymous, o.auth_deleted, o.created_at
       from app_users me join app_users o on o.person = me.person and o.uid <> me.uid where me.uid = $1 order by o.created_at desc nulls last, o.uid`,
    [uid],
  );

export async function userTotals(uid: string) {
  return (await one<{ lifetime: number; month: number; guides: number; guide_cost: number; first_at: Date | null; last_guide_at: Date | null }>(
    `with guides as (select distinct request_id from usage_events where uid = $1 and ${FOR_A_GUIDE})
     select coalesce(sum(cost_usd), 0)::float8 as lifetime,
            coalesce(sum(cost_usd) filter (where occurred_at >= date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'), 0)::float8 as month,
            count(distinct request_id) filter (where ${FOR_A_GUIDE})::int as guides,
            coalesce(sum(cost_usd) filter (where request_id in (select request_id from guides)), 0)::float8 as guide_cost,
            min(occurred_at) as first_at, max(occurred_at) filter (where ${FOR_A_GUIDE}) as last_guide_at
       from usage_events where uid = $1`,
    [uid],
  ))!;
}

export interface UsageEventRow {
  id: string;
  occurred_at: Date;
  provider: string;
  model: string;
  operation: string;
  input_tokens: number;
  cached_input_tokens: number;
  output_tokens: number;
  characters: number;
  requests: number;
  cost_usd: number;
  place_id: string | null;
  request_id: string | null;
  tier: string | null;
}

export const recentEvents = (uid: string, limit = 40) =>
  query<UsageEventRow>('select * from usage_events where uid = $1 order by occurred_at desc limit $2', [uid, limit]);

export interface AppAuditRow {
  id: string;
  occurred_at: Date;
  action: string;
  actor_type: string | null;
  actor_id: string | null;
  actor_email: string | null;
  target_uid: string | null;
  source: string | null;
  details: Record<string, unknown>;
}

export const appAuditFor = (uid: string) =>
  query<AppAuditRow>('select * from app_audit_events where target_uid = $1 order by occurred_at desc limit 20', [uid]);

/** World Guide's own audit trail: accounts, trials, subscriptions, hidden events and spending limits. */
export const appAuditLog = (f: { q?: string; action?: string; before?: Date; limit: number }) =>
  query<AppAuditRow>(
    `select * from app_audit_events
      where ($1::text is null or action like $1 || '%') and ($2::timestamptz is null or occurred_at < $2)
        and ($3::text is null or action ilike $3 or target_uid ilike $3 or details->>'title' ilike $3)
      order by occurred_at desc, id limit $4`,
    [f.action ?? null, f.before ?? null, f.q ? containing(f.q) : null, f.limit],
  );
