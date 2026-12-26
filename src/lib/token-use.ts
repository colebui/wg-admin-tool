// Tokens: what everyone may use up in a month, and what they did use. Every action in the app that costs us
// money takes as many tokens as it costs cents on average, so $20 a month are 2,000 of them. An answer that is
// there already takes none, but the backend notes what it would have cost. It does the counting and stops
// people at their limit; the console shows it, and can ask for another limit for one person.
//
// Someone with several accounts has one limit for all of them. The backend counts each account on its own and
// sends it that way, so they are added up here.
import { one, query } from './db';
import { readable } from './providers';
import { getSetting, type Settings } from './settings';
import { limitState, NEARLY, type LimitState } from './limits';
import type { PersonInfo } from './people';

export type TokenSystem = Settings['token_system'];

export interface TokenPrice {
  action: string;
  label: string;
  tokens: number;
  usd: number;
  basis: string | null;
}
/** What the actions take, and what everyone gets. Null until the live backend has tokens. */
export async function tokenSystem(): Promise<{ system: TokenSystem; prices: TokenPrice[] } | null> {
  const [system, prices] = await Promise.all([
    getSetting('token_system'),
    query<TokenPrice>('select action, label, tokens::float8 as tokens, usd::float8 as usd, basis from token_prices order by position'),
  ]);
  return system && { system, prices };
}

/** The current month, as tokens count it: in UTC, for everyone. */
export const thisMonth = (now = new Date()) => now.toISOString().slice(0, 7);
/** The first day of the month after it, when everyone starts from nothing. */
export const startsOver = (month: string) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 1));
export const monthName = (month: string, style: 'long' | 'short' = 'long') =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: style, ...(style === 'long' ? { year: 'numeric' } : {}), timeZone: 'UTC' });

/** The months to pick from, newest first. This one is always there, even if nobody has used anything yet. */
export async function tokenMonths(most = 4, now = new Date()): Promise<string[]> {
  const rows = await query<{ month: string }>('select distinct month from token_months order by month desc limit $1', [most]);
  return [...new Set([thisMonth(now), ...rows.map((r) => r.month)])].sort().reverse().slice(0, most);
}

/** Where someone stands in a month. */
export interface TokenUse {
  used: number;
  limit: number;
  /** When the app first refused them something new. */
  reachedAt: Date | null;
}
/** A limit is reached with a few tokens to spare: a new guide takes 17, so for someone with 16 left it's refused. */
export const tokenState = ({ used, limit, reachedAt }: TokenUse): LimitState => (reachedAt ? 'reached' : limitState({ spent: used, limit }));
const REACHED = '("reachedAt" is not null or used >= "limit")';

/** SQL: who the account `m.uid` belongs to, with app_users as `u`. One that nobody else's belongs with is on its own. */
const OWNER = 'coalesce(u.person, m.uid)';
/** SQL: the same for an account given as a parameter, such as `$1`. */
const ownerOf = (uid: string) => `coalesce((select person from app_users where uid = ${uid}), ${uid})`;

/**
 * SQL: one row per person and month. It goes by the account with a name if there is one, and then by the one that used
 * the most. The limit that was written last counts, because an account nobody has used since it turned out to be
 * someone's second one still has its own.
 */
export const PERSON_MONTHS = `(
  select ${OWNER} as owner, m.month, count(*)::int as accounts,
         (array_agg(m.uid order by coalesce(u.is_anonymous, true), m.used desc, m.uid))[1] as uid,
         sum(m.used)::float8 as used, (array_agg(m.token_limit order by m.updated_at desc nulls last))[1]::float8 as "limit",
         min(m.limit_reached_at) as "reachedAt", sum(m.cost_usd)::float8 as cost, sum(m.saved_usd)::float8 as "savedCost",
         coalesce(sum(a.new), 0)::int as new, coalesce(sum(a.saved), 0)::int as saved, bool_or(m.used > 0 or m.actions <> '{}') as active
    from token_months m left join app_users u using (uid)
    left join lateral (select sum((x.value->>'new')::int) as new, sum((x.value->>'saved')::int) as saved from jsonb_each(m.actions) x) a on true
   group by 1, 2)`;

export interface TokenTotals {
  people: number;
  used: number;
  cost: number;
  savedCost: number;
  /** Answers someone got that were there already. */
  saved: number;
  /** People at their limit, and those who are close to it. */
  reached: number;
  near: number;
}
export async function tokenTotals(month: string): Promise<TokenTotals> {
  return (await one<TokenTotals>(
    `select count(*) filter (where active)::int as people, coalesce(sum(used), 0)::float8 as used,
            coalesce(sum(cost), 0)::float8 as cost, coalesce(sum("savedCost"), 0)::float8 as "savedCost", coalesce(sum(saved), 0)::int as saved,
            count(*) filter (where ${REACHED})::int as reached,
            count(*) filter (where not ${REACHED} and used >= "limit" * $2)::int as near
       from ${PERSON_MONTHS} p where month = $1`,
    [month, NEARLY],
  ))!;
}

export interface ActionUse {
  action: string;
  label: string;
  new: number;
  saved: number;
  tokens: number;
  cost: number;
  savedCost: number;
}
/** What the tokens went to, in the order of the price list: for everyone, or for one person. */
export async function tokensByAction(month: string, uid?: string): Promise<ActionUse[]> {
  const rows = await query<Omit<ActionUse, 'label'> & { label: string | null }>(
    `select a.key as action, max(p.label) as label, sum((a.value->>'new')::int)::int as new, sum((a.value->>'saved')::int)::int as saved,
            sum((a.value->>'tokens')::float8)::float8 as tokens, sum((a.value->>'costUsd')::float8)::float8 as cost,
            sum((a.value->>'savedUsd')::float8)::float8 as "savedCost"
       from token_months m left join app_users u using (uid) cross join jsonb_each(m.actions) a left join token_prices p on p.action = a.key
      where m.month = $1 and ($2::text is null or ${OWNER} = ${ownerOf('$2')})
      group by a.key order by min(p.position) nulls last, a.key`,
    [month, uid ?? null],
  );
  return rows.map((r) => ({ ...r, label: r.label ?? readable(r.action) }));
}

export type TokenDay = { day: string; tokens: number };
/**
 * One point per day of the month, up to today. They add up to less than the month: the backend leaves out searches
 * of areas and venues, since together with when a place was searched, their day would tell who was there.
 */
export const tokensByDay = (month: string, uid?: string, now = new Date()) =>
  query<TokenDay>(
    `select to_char(d, 'YYYY-MM-DD') as day, coalesce(sum((m.days->>to_char(d, 'YYYY-MM-DD'))::float8), 0)::float8 as tokens
       from generate_series($1::date::timestamp, least($1::date + interval '1 month' - interval '1 day', $3::date::timestamp), interval '1 day') d
       left join (token_months m left join app_users u using (uid)) on m.month = $4 and ($2::text is null or ${OWNER} = ${ownerOf('$2')})
      group by d order by d`,
    [`${month}-01`, uid ?? null, now.toISOString().slice(0, 10), month],
  );

export interface PersonTokens extends PersonInfo, TokenUse {
  /** How many accounts of theirs are in this. */
  accounts: number;
  cost: number;
  savedCost: number;
  new: number;
  saved: number;
}
/** Everyone who used the app in a month, the ones with the most tokens first. */
export const tokenPeople = (month: string, most = 200) =>
  query<PersonTokens>(
    `select p.uid, u.email, u.display_name, coalesce(u.is_anonymous, true) as is_anonymous, coalesce(u.auth_deleted, false) as auth_deleted,
            p.accounts, p.used, p."limit", p."reachedAt", p.cost, p."savedCost", p.new, p.saved
       from ${PERSON_MONTHS} p left join app_users u using (uid)
      where p.month = $1 order by p.used desc, p."savedCost" desc, p.uid limit $2`,
    [month, most],
  );

export interface MyTokens extends TokenUse {
  cost: number;
  savedCost: number;
}
/**
 * Where the person with this account stands this month. Someone who hasn't used a token yet has no row, but may have a
 * limit of their own, which the row of an earlier month tells. Null until the live backend has tokens.
 */
export async function tokensOf(uid: string, now = new Date()): Promise<MyTokens | null> {
  const [system, latest] = await Promise.all([
    getSetting('token_system'),
    one<MyTokens & { month: string }>(
      `select month, used, "limit", cost, "savedCost", "reachedAt" from ${PERSON_MONTHS} p where owner = ${ownerOf('$1')} order by month desc limit 1`,
      [uid],
    ),
  ]);
  if (latest?.month === thisMonth(now)) return latest;
  const limit = latest?.limit ?? system?.tokens;
  return limit === undefined ? null : { used: 0, limit, cost: 0, savedCost: 0, reachedAt: null };
}
