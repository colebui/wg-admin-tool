// Guides made by hand, before anyone asked for them: texts that a batch wrote ahead, and guides an admin had
// written one at a time. What a batch made and cost comes from the backend (adminApi GET /guides/batches). The
// rest is in its log and in the calls it paid for.
import { one, query } from './db';
import { FOR_A_GUIDE } from './spend';
import { GUIDE_TEXT } from './traces';

export interface GuideBatch {
  id: string;
  started_at: Date | null;
  ended_at: Date;
  guides: number;
  left_out: number;
  failed: number;
  cost_usd: number;
  model: string | null;
  prompt_version: string | null;
  /** The city with the most guides first. */
  cities: { city: string; guides: number }[];
}

export interface ManualGuides {
  /** The latest first. */
  batches: GuideBatch[];
  /** Texts that arrived after the last batch that said what it made. Null when every one of them is accounted for. */
  unreported: { texts: number; at: Date } | null;
  /** Written one at a time. `replaced` of them took the place of an older guide. */
  single: { guides: number; replaced: number; cost: number; last_at: Date | null };
  /** How often a text from a batch became the first guide of a place, because someone opened it. */
  opened: number;
  /** What it costs lately when Claude writes a text while someone waits. Null when nobody has waited for one. */
  liveText: number | null;
}

export async function manualGuides(): Promise<ManualGuides> {
  const [batches, unreported, single, cost, opened, live] = await Promise.all([
    query<GuideBatch>('select * from guide_batches order by ended_at desc, id'),
    // A batch hands in its texts first, a hundred at a time, and then what it made.
    one<{ texts: number | null; at: Date | null }>(
      `select sum((details->>'count')::int)::int as texts, max(occurred_at) as at from app_audit_events
        where action = 'guide.prepare' and details->>'count' ~ '^[0-9]{1,6}$'
          and occurred_at > coalesce((select max(occurred_at) from app_audit_events where action = 'guide.batch'), '-infinity')`,
    ),
    one<{ guides: number; replaced: number; last_at: Date | null }>(
      `select count(*)::int as guides, count(*) filter (where details->>'replacing' = 'true')::int as replaced, max(occurred_at) as last_at
         from app_audit_events where action = 'guide.write'`,
    ),
    // Nobody opened these, so they are booked on "system".
    one<{ usd: number }>(
      `select coalesce(sum(cost_usd), 0)::float8 as usd from usage_events
        where request_id in (select request_id from usage_events where uid = 'system' and ${FOR_A_GUIDE})`,
    ),
    one<{ n: number }>(`select count(*)::int as n from traces where ${GUIDE_TEXT} = 'ahead' and route is distinct from '/writeAhead'`),
    // Only Claude's: the model before it wrote for much less, and looked nothing up on the web.
    one<{ usd: number | null }>(
      `select avg(usd)::float8 as usd from (
         select sum(cost_usd) as usd from usage_events
          where operation = 'place_content' and provider = 'anthropic' and uid <> 'system' and occurred_at >= now() - interval '30 days' group by request_id) x`,
    ),
  ]);
  return {
    batches,
    unreported: unreported?.texts && unreported.at ? { texts: unreported.texts, at: unreported.at } : null,
    single: { ...single!, cost: cost!.usd },
    opened: opened!.n,
    liveText: live!.usd,
  };
}

/** All of it added up. `cost` leaves out texts that nobody has said the cost of. */
export function totals({ batches, unreported, single }: ManualGuides) {
  const sum = (of: (b: GuideBatch) => number) => batches.reduce((n, b) => n + of(b), 0);
  const inBatches = sum((b) => b.guides);
  const texts = inBatches + (unreported?.texts ?? 0);
  const batchCost = sum((b) => b.cost_usd);
  return { texts, guides: texts + single.guides, batchCost, cost: batchCost + single.cost, perText: inBatches ? batchCost / inBatches : null };
}

/** How many of them are in which city, the most first. The country is there to tell two Athens apart. */
export function byCity(batches: Pick<GuideBatch, 'cities'>[]) {
  const all = new Map<string, number>();
  for (const { city, guides } of batches.flatMap((b) => b.cities)) all.set(city, (all.get(city) ?? 0) + guides);
  return [...all].map(([full, guides]) => {
    const [city, ...country] = full.split(', ');
    return { full, city: city!, country: country.join(', '), guides };
  }).sort((a, b) => b.guides - a.guides || a.full.localeCompare(b.full));
}
