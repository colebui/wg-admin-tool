// Tokens: what people may use up, and what they did use. Every action in the app that costs us money takes as
// many tokens as it costs cents on average. How many someone gets each month goes by their plan. Others never run
// out: everyone gets some to start with, and can buy more. An answer that is there already takes none, but the
// backend notes what it would have cost. It does the counting and stops people who have too few left; the console
// shows it, and can ask for another number a month for one person.
//
// Where someone stands now is in app_users, and what they used in a calendar month in token_months. The two don't
// match for a plan, because a month that is paid begins with the payment.
//
// Someone with several accounts has the same tokens with all of them. For the calendar months, the backend counts each
// account on its own and sends it that way, so they are added up here.
import { one, query } from './db';
import { readable } from './providers';
import { getSetting, type Plan, type TokenSystem } from './settings';
import { NEARLY, type LimitState } from './limits';
import type { PersonInfo } from './people';

export interface TokenPrice {
  action: string;
  label: string;
  tokens: number;
  usd: number;
  basis: string | null;
}
/** What the actions take, and how many tokens people get. Null until the live backend has tokens. */
export async function tokenSystem(): Promise<{ system: TokenSystem; prices: TokenPrice[] } | null> {
  const [system, prices] = await Promise.all([
    getSetting('token_system'),
    query<TokenPrice>('select action, label, tokens::float8 as tokens, usd::float8 as usd, basis from token_prices order by position'),
  ]);
  return system && { system, prices };
}

/** The current month, as tokens count it: in UTC, for everyone. */
export const thisMonth = (now = new Date()) => now.toISOString().slice(0, 7);
export const monthName = (month: string, style: 'long' | 'short' = 'long') =>
  new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: style, ...(style === 'long' ? { year: 'numeric' } : {}), timeZone: 'UTC' });

/** The months to pick from, newest first. This one is always there, even if nobody has used anything yet. */
export async function tokenMonths(most = 4, now = new Date()): Promise<string[]> {
  const rows = await query<{ month: string }>('select distinct month from token_months order by month desc limit $1', [most]);
  return [...new Set([thisMonth(now), ...rows.map((r) => r.month)])].sort().reverse().slice(0, most);
}

/** Where someone stands now. */
export interface TokenUse {
  /** Used of this month's tokens, and how many it came with. */
  used: number;
  limit: number;
  /** What's left of those that never run out. */
  extra: number;
  /** When the month is over: at the next payment for a plan, or on the 1st. */
  resetsAt: string | null;
  state: LimitState;
}
/** All they can still use up. */
export const tokensLeft = ({ used, limit, extra }: Pick<TokenUse, 'used' | 'limit' | 'extra'>) => Math.max(0, limit - used) + extra;

const LEFT = '(greatest(u.tokens_limit - u.tokens_used, 0) + u.tokens_extra)';
/** SQL: someone is out of tokens with a few of them to spare. A new guide takes 17, so for someone with 16 left it's refused. */
const STATE = `case when ${LEFT} < coalesce((select tokens from token_prices where action = 'guide'), 1) then 'reached'
                    when ${LEFT} <= u.tokens_limit * ${(1 - NEARLY).toFixed(2)} then 'near' else 'fine' end`;
/** SQL: the TokenUse of an account, with app_users as `u`. Null until the live backend has tokens. */
export const TOKEN_USE = `case when u.tokens_limit is not null then jsonb_build_object('used', u.tokens_used, 'limit', u.tokens_limit,
  'extra', u.tokens_extra, 'resetsAt', u.tokens_resets_at, 'state', ${STATE}) end`;

/** SQL: who the account `m.uid` belongs to, with app_users as `u`. One that nobody else's belongs with is on its own. */
const OWNER = 'coalesce(u.person, m.uid)';
/** SQL: the same for an account given as a parameter, such as `$1`. */
const ownerOf = (uid: string) => `coalesce((select person from app_users where uid = ${uid}), ${uid})`;

/** SQL: one account for each person, and where they stand. It's one with a plan if they have any, and then the one they used last. */
const PEOPLE = `(
  select distinct on (coalesce(u.person, u.uid)) coalesce(u.person, u.uid) as owner, u.plan, ${TOKEN_USE} as tokens
    from app_users u where not u.auth_deleted
   order by 1, u.plan = 'free', u.last_sign_in_at desc nulls last, u.uid)`;

/** SQL: one row per person and month. It goes by the account with a name if there is one, and then by the one that used the most. */
const PERSON_MONTHS = `(
  select ${OWNER} as owner, m.month, count(*)::int as accounts,
         (array_agg(m.uid order by coalesce(u.is_anonymous, true), m.used desc, m.uid))[1] as uid,
         sum(m.used)::float8 as used, min(m.limit_reached_at) as "ranOutAt", sum(m.cost_usd)::float8 as cost, sum(m.saved_usd)::float8 as "savedCost",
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
  /** People who were refused something in that month, because they had too few tokens for it. */
  ranOut: number;
}
export async function tokenTotals(month: string): Promise<TokenTotals> {
  return (await one<TokenTotals>(
    `select count(*) filter (where active)::int as people, coalesce(sum(used), 0)::float8 as used,
            coalesce(sum(cost), 0)::float8 as cost, coalesce(sum("savedCost"), 0)::float8 as "savedCost", coalesce(sum(saved), 0)::int as saved,
            count("ranOutAt")::int as "ranOut"
       from ${PERSON_MONTHS} p where month = $1`,
    [month],
  ))!;
}

/** How many people have each plan now, how many of them have no tokens left, and how many have only a few. */
export interface PlanUse {
  plan: Plan;
  people: number;
  out: number;
  few: number;
}
export const planUse = () =>
  query<PlanUse>(
    `select plan, count(*)::int as people, count(*) filter (where tokens->>'state' = 'reached')::int as out, count(*) filter (where tokens->>'state' = 'near')::int as few
       from ${PEOPLE} p group by plan`,
  );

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

/** What someone used in a calendar month. */
export interface MonthUse {
  used: number;
  /** When they were first refused something, because they had too few tokens for it. */
  ranOutAt: Date | null;
  cost: number;
  savedCost: number;
  new: number;
  saved: number;
}
export interface PersonTokens extends PersonInfo, MonthUse {
  /** How many accounts of theirs are in this. */
  accounts: number;
  /** What they have now, whichever month this is about. */
  plan: Plan | null;
  tokens: TokenUse | null;
}
const MONTH_USE = 'p.used, p."ranOutAt", p.cost, p."savedCost", p.new, p.saved';

/** Everyone who used the app in a month, the ones with the most tokens first. */
export const tokenPeople = (month: string, most = 200) =>
  query<PersonTokens>(
    `select p.uid, u.email, u.display_name, coalesce(u.is_anonymous, true) as is_anonymous, coalesce(u.auth_deleted, false) as auth_deleted,
            p.accounts, ${MONTH_USE}, o.plan, o.tokens
       from ${PERSON_MONTHS} p left join app_users u using (uid) left join ${PEOPLE} o using (owner)
      where p.month = $1 order by p.used desc, p."savedCost" desc, p.uid limit $2`,
    [month, most],
  );

/** What the person with this account used in a month, with all of their accounts. Undefined for someone who did nothing. */
export const monthOf = (uid: string, month: string) =>
  one<MonthUse>(`select ${MONTH_USE} from ${PERSON_MONTHS} p where p.owner = ${ownerOf('$1')} and p.month = $2`, [uid, month]);
