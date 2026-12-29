// Risk scores for the demo dataset, worked out from the usage it already has, so that a person's page says the same as
// their score. Three of its guests behave like bots, and some people have more than one account.
//
// The points are made up. They are not the ones World Guide goes by, because everyone can read this repository.
import type { Pool, PoolClient } from 'pg';
import type { RiskRules } from '../src/lib/settings';
import { upsertRisks, type ApiRisk } from '../src/lib/worldguide';
import type { UsageRow } from './usage-gen';

const DAY = 86_400_000;
const WEEKS = 4;

export const DEMO_RULES: RiskRules = {
  points: {
    no_proof: { 8: 30 }, shared_copy: { 4: 20 }, apple_account: { 2: 20, 6: 30 }, only_guides: { 12: 25 }, burst: { 14: 25 }, clockwork: { 75: 20 }, daily_limit: { 3: 15 },
    rushed: { 20: 15 }, data_center: { 5: 10 }, same_network: { 10: 10 }, throwaway_email: { 1: 15 }, paying: { 60: -30 }, apple_sign_in: { 1: -10 }, regular: { 45: -5 },
  },
  most: { behavior: 65, network: 15 },
  levels: { check: 40, block: 65, review: 85 },
  blockNeeds: 30,
};
const KIND: Record<string, string> = {
  no_proof: 'app', shared_copy: 'app', apple_account: 'accounts', only_guides: 'behavior', burst: 'behavior', clockwork: 'behavior', daily_limit: 'behavior',
  rushed: 'behavior', data_center: 'network', same_network: 'network', throwaway_email: 'email', paying: 'trust', apple_sign_in: 'trust', regular: 'trust',
};

type Someone = { uid: string; weight: number; joined: number; plan: string; guest: boolean };

/** What gave each bot away. It asked for `guides` in less than an hour, that many days ago. A new guest has tokens for 17. */
const BOTS = [
  { daysAgo: 1, at: '03:12', guides: 17, signs: ['no_proof', 'only_guides', 'burst', 'data_center'] },
  { daysAgo: 4, at: '09:40', guides: 14, signs: ['no_proof', 'only_guides', 'clockwork'] },
  { daysAgo: 16, at: '22:05', guides: 16, signs: ['only_guides', 'burst', 'clockwork', 'data_center'] },
];
type Bot = (typeof BOTS)[number] & { uid: string };

/**
 * Turns three new guests into bots, which ask for one guide after the other. These are guides that others would have
 * asked for around that time, so the days cost what they did before. Returns the usage without what the three had before.
 */
export function makeBots(usage: UsageRow[], users: Someone[], now: number): { bots: Bot[]; rows: UsageRow[] } {
  const guests = users.filter((u) => u.guest).sort((a, b) => a.joined - b.joined);
  const bots = BOTS.map((bot) => ({ ...bot, uid: guests.splice(guests.findIndex((g) => g.joined > bot.daysAgo), 1)[0]!.uid }));
  const rows = usage.filter((r) => !bots.some((b) => b.uid === r.uid));
  const written = new Set(rows.filter((r) => r.operation === 'place_content').map((r) => r.requestId));
  const requests = new Map<string, UsageRow[]>();
  for (const r of rows) if (r.requestId && written.has(r.requestId)) requests.set(r.requestId, [...(requests.get(r.requestId) ?? []), r]);
  const free = [...requests.values()].filter((calls) => !calls.some((c) => c.tier === 'premium'));
  for (const bot of bots) {
    const start = Date.parse(`${new Date(now - bot.daysAgo * DAY).toISOString().slice(0, 10)}T${bot.at}:00Z`);
    // Every second one of those nearby, so that the others still have a day of their own.
    const taken = free.sort((a, b) => Math.abs(+a[0]!.at - start) - Math.abs(+b[0]!.at - start)).filter((_, i) => i % 2 === 0).slice(0, bot.guides);
    for (const [n, calls] of taken.entries()) {
      free.splice(free.indexOf(calls), 1);
      const uneven = bot.signs.includes('clockwork') ? 0 : ((n * 17) % 41) * 1000;
      const later = start + n * 97_000 + uneven - calls[0]!.at.getTime();
      for (const c of calls) Object.assign(c, { uid: bot.uid, at: new Date(c.at.getTime() + later) });
    }
  }
  return { bots, rows };
}

/** Accounts that belong to the same person: three that someone made one after the other, and a guest who has signed in since. */
export function samePerson(users: Someone[]): string[][] {
  const few = users.filter((u) => u.plan === 'free').sort((a, b) => a.weight - b.weight);
  const take = (n: number, which: (u: Someone) => boolean) => few.filter(which).slice(0, n).map((u) => few.splice(few.indexOf(u), 1)[0]!.uid);
  const three = take(3, (u) => u.joined < 29);
  return [three, [...take(1, (u) => u.guest && u.joined > 40), ...take(1, (u) => !u.guest && u.joined > 40)]];
}

/** `day` is when it happened. One that has none always counts. */
interface Found { sign: string; value: number; text: string; day?: string }

/** The score on a day, the way the backend works it out (its functions/src/risk/score.ts). */
function scoreOn(day: string, found: Found[], paying: boolean) {
  const since = new Date(Date.parse(day) - 6 * DAY).toISOString().slice(0, 10);
  const sums: Record<string, number> = {};
  const reasons = found.filter((f) => !f.day || (f.day >= since && f.day <= day)).flatMap(({ sign, value, text, day: on }) => {
    const points = Object.entries(DEMO_RULES.points[sign]!).filter(([from]) => value >= Number(from)).at(-1)?.[1];
    if (!points || (sign === 'regular' && sums.behavior)) return [];
    const kind = KIND[sign]!;
    sums[kind] = Math.min((sums[kind] ?? 0) + points, DEMO_RULES.most[kind] ?? Infinity);
    return [{ sign, points, text, on: (sign !== 'data_center' && on) || null }]; // that one is about a whole week
  });
  const score = Math.max(0, Math.min(100, Object.values(sums).reduce((a, b) => a + b, 0)));
  const { check, block, review } = DEMO_RULES.levels;
  const mayBlock = !paying && (sums.behavior ?? 0) >= DEMO_RULES.blockNeeds;
  return { score, level: score < check ? 'none' : score < block || !mayBlock ? 'check' : score < review ? 'block' : 'review', reasons: reasons.sort((a, b) => b.points - a.points) };
}

/** A score for everyone who asked for something in the last four weeks. Returns how many that are. */
export async function seedRisks(db: Pool | PoolClient, bots: Bot[], { now = Date.now() } = {}) {
  const { rows: days } = await db.query<{ uid: string; day: string; asked: number; last: Date }>(
    `select uid, to_char(at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*)::int as asked, max(at) as last
       from (select uid, min(occurred_at) as at from usage_events where operation in ('place_content', 'tts', 'itinerary_chat') group by uid, request_id
             union all select uid, occurred_at from traces where cache = 'hit') x
      where at >= $1 and uid not in ('deleted', 'system') group by 1, 2 order by 1, 2`,
    [new Date(now - WEEKS * 7 * DAY)],
  );
  const { rows: users } = await db.query<{ uid: string; made: Date; paying: boolean; apple: boolean; named: boolean; recent: number }>(
    `select u.uid, u.created_at as made, u.plan <> 'free' as paying, 'apple.com' = any(u.providers) as apple, not u.is_anonymous as named,
            (select count(*)::int from app_users o where o.person = u.person and o.created_at > $1) as recent
       from app_users u where not u.auth_deleted order by u.created_at desc`,
    [new Date(now - 30 * DAY)],
  );
  const today = new Date(now).toISOString().slice(0, 10);
  const age = (at: Date) => Math.floor((now - at.getTime()) / DAY);
  // Things that happen to honest people as well: a VPN, and not taking no for an answer.
  const honest = users.filter((u) => !u.paying && !u.recent && !bots.some((s) => s.uid === u.uid));
  const [vpn, eager] = [honest.at(3)?.uid, honest.at(8)?.uid];
  const second = users.find((u) => u.recent > 1 && u.named)?.uid;

  const accounts = users.flatMap((u): ApiRisk[] => {
    const active = days.filter((d) => d.uid === u.uid);
    const last = active.at(-1);
    if (!last) return [];
    const found: Found[] = [];
    const add = (sign: string, value: number, text: string, day?: string) => found.push({ sign, value, text, day });
    const bot = bots.find((s) => s.uid === u.uid);
    const on = bot ? new Date(now - bot.daysAgo * DAY).toISOString().slice(0, 10) : active.toSorted((a, b) => b.asked - a.asked)[0]!.day;
    const n = active.find((d) => d.day === on)?.asked ?? 0;
    const signs = bot?.signs ?? [];
    if (signs.includes('no_proof')) add('no_proof', n, `${n} of ${n} requests came without Apple's proof that they are from the real app`, on);
    if (u.recent) add('apple_account', u.recent, `${u.recent} accounts made with the same Apple Account within 30 days`);
    if (signs.includes('only_guides')) add('only_guides', n, `Asked for ${n} guides or plans, and never for anything that the app asks for by itself`, on);
    if (bot && signs.includes('burst')) add('burst', bot.guides, `${bot.guides} new guides within an hour`, on);
    if (signs.includes('clockwork')) add('clockwork', 97, '97% of the pauses between requests were the same', on);
    if (u.uid === eager) add('daily_limit', 3, 'Reached a daily limit 3 days in a row', on);
    if (u.uid === eager || u.uid === second) add('rushed', 23, 'Went on 23 times after being told to slow down', u.uid === eager ? on : last.day);
    if (signs.includes('data_center') || u.uid === vpn || u.uid === eager) add('data_center', Math.max(n, 6), `${Math.max(n, 6)} requests came from a data center, like those of bots and some VPNs`, u.uid === vpn ? last.day : on);
    if (u.uid === second) add('throwaway_email', 1, 'Has a throwaway email address');
    if (u.paying) add('paying', age(u.made), `Has been paying for ${age(u.made)} days`);
    if (u.apple) add('apple_sign_in', 1, 'Signed in with Apple');
    add('regular', age(u.made), `Has been around for ${age(u.made)} days without anything unusual`);
    const highest = active.map((d) => ({ ...scoreOn(d.day, found, u.paying), on: d.day })).reduce((best, next) => (next.score >= best.score ? next : best));
    return [{ uid: u.uid, seenAt: last.last.toISOString(), ...scoreOn(today, found, u.paying), highest }];
  });
  return upsertRisks(db, accounts, { rules: DEMO_RULES });
}
