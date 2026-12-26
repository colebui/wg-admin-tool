// The risk score: how much an account looks like a bot, or like someone who gets around the limits. World Guide's
// backend works it out, from 0 to 100: signs give points, and a few of them take some away. So far it only watches.
// Nobody is checked, blocked or banned because of it, and the console shows what would have happened.
import { one, query } from './db';
import type { PersonInfo } from './people';
import { readable } from './providers';
import { getSetting, type RiskRules } from './settings';

/** What a score would lead to, the mildest first. A backend newer than this console may know others. */
export const LEVELS = ['check', 'block', 'review'] as const;
export type Level = (typeof LEVELS)[number];
export const isLevel = (level: string): level is Level => (LEVELS as readonly string[]).includes(level);

export interface Reason {
  sign: string;
  /** Below zero for what speaks for someone. */
  points: number;
  /** In the backend's words. */
  text: string;
  /** The day it happened, for what belongs to one. */
  on: string | null;
}
interface Scored {
  score: number;
  level: string;
  /** The ones that gave the most points first. */
  reasons: Reason[];
}
export interface Risk extends Scored {
  /** The last request for a guide or a plan. */
  seen_at: Date;
  /** The highest score of the last four weeks. */
  highest: Scored & { on: string };
}
export interface AccountRisk extends PersonInfo, Risk {}

const RISK = `r.seen_at, r.score, r.level, r.reasons,
  json_build_object('score', r.highest_score, 'level', r.highest_level, 'reasons', r.highest_reasons, 'on', r.highest_on) as highest`;

/** Null when an account hasn't asked for anything lately. Then there's nothing to go by. */
export const riskOf = async (uid: string) => (await one<Risk>(`select ${RISK} from risk_scores r where uid = $1`, [uid])) ?? null;

/** Everyone who has a score, the highest first. */
export const risks = (most = 200) =>
  query<AccountRisk>(
    `select r.uid, u.email, u.display_name, coalesce(u.is_anonymous, true) as is_anonymous, coalesce(u.auth_deleted, false) as auth_deleted, ${RISK}
       from risk_scores r left join app_users u using (uid)
      order by r.score desc, r.highest_score desc, r.seen_at desc, r.uid limit $1`,
    [most],
  );

export interface RiskTotals {
  accounts: number;
  /** How many would be at each level today, and how many were on their worst day of the last four weeks. */
  now: Record<Level, number>;
  worst: Record<Level, number>;
}
export async function riskTotals(): Promise<RiskTotals> {
  const rows = await query<{ level: string; worst: string; n: number }>('select level, highest_level as worst, count(*)::int as n from risk_scores group by 1, 2');
  const count = (key: 'level' | 'worst') =>
    Object.fromEntries(LEVELS.map((level) => [level, rows.filter((r) => r[key] === level).reduce((sum, r) => sum + r.n, 0)])) as Record<Level, number>;
  return { accounts: rows.reduce((sum, r) => sum + r.n, 0), now: count('level'), worst: count('worst') };
}

/** Null until the live backend has a score. After that, it collects signs, and needs rules before there is a number. */
export async function riskSystem(): Promise<{ rules: RiskRules | null } | null> {
  const [rules, sync] = await Promise.all([
    getSetting('risk_rules'),
    one<{ last_ok_at: Date | null }>(`select last_ok_at from sync_state where stream = 'risk'`),
  ]);
  return rules || sync?.last_ok_at ? { rules } : null;
}

// ---------- The rules, in words ----------

/** What each sign counts, with the number it takes. */
const SIGNS: Record<string, (from: string) => string> = {
  no_proof: (n) => `${n} requests without Apple’s proof that they are from the real app`,
  shared_copy: (n) => `${n} accounts on one copy of the app in a day`,
  apple_account: (n) => `${n} accounts made with one Apple Account in 30 days`,
  used_phone: () => 'Someone else had free days on the iPhone before',
  only_guides: (n) => `${n} guides or plans in a day, and nothing that the app asks for by itself`,
  burst: (n) => `${n} new guides within an hour`,
  clockwork: (n) => `${n}% of all pauses the same, or active in ${n}% of a day’s hours`,
  daily_limit: (n) => `${n} days in a row at a daily limit`,
  rushed: (n) => `Went on ${n} times after being told to slow down`,
  data_center: (n) => `${n} requests from a data center in a week`,
  same_network: (n) => `${n} new accounts from one network in a day`,
  throwaway_email: () => 'A throwaway email address',
  paying: (n) => `Has been paying for ${n} days`,
  apple_sign_in: () => 'Signed in with Apple',
  regular: (n) => `Around for ${n} days without anything unusual`,
};
export const signLabel = (sign: string, from: string) => SIGNS[sign]?.(from) ?? `${readable(sign)}, from ${from} on`;

/** One line for each number of a sign that changes the points. */
export function pointList({ points }: RiskRules): { sign: string; from: number; points: number }[] {
  const order = Object.keys(SIGNS);
  const rank = (sign: string) => (order.includes(sign) ? order.indexOf(sign) : order.length);
  return Object.keys(points)
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((sign) => Object.entries(points[sign]!).map(([from, n]) => ({ sign, from: Number(from), points: n })).sort((a, b) => a.from - b.from));
}

/** What the signs of one kind are about. */
const KINDS: Record<string, string> = {
  behavior: 'What someone does', network: 'the network they come from', app: 'the app they use', accounts: 'their other accounts', email: 'their email address',
};
/** "What someone does gives 60 points at most, the network they come from 20." Empty when nothing has a maximum. */
export function mostInWords({ most }: RiskRules, number: (n: number) => string): string {
  const kinds = [...Object.keys(KINDS).filter((k) => most[k] !== undefined), ...Object.keys(most).filter((k) => !KINDS[k])];
  const words = kinds.map((k, i) => `${KINDS[k] ?? readable(k).toLowerCase()}${i ? '' : ' gives'} ${number(most[k]!)}${i ? '' : ' points at most'}`).join(', ');
  return words && `${words[0]!.toUpperCase()}${words.slice(1)}.`;
}
