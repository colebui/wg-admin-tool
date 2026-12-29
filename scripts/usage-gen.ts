// Shared by seed.ts and sample-usage.ts: a seeded PRNG, the backend's price table, and a
// generator for realistic per-guide usage (Place Details -> Claude -> narration).
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

// Mulberry32: a tiny seeded PRNG so every run produces the same data.
export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function helpers(rand: () => number) {
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  const int = (lo: number, hi: number) => Math.floor(between(lo, hi + 1));
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rand() * xs.length)]!;
  return { rand, between, int, pick };
}

// Prices mirror world-tour-guide functions/src/pricing.ts (PRICE_VERSION 2026-12-24).
export const PRICE_VERSION = '2026-12-24';
const perThousand = (usd: number) => (requests: number) => (requests * usd) / 1e3;
export const price = {
  sonnet: (input: number, cached: number, output: number) => ((input - cached) * 2 + cached * 0.1 + output * 10) / 1e6,
  webSearch: perThousand(10),
  tts1hd: (chars: number) => (chars * 30) / 1e6,
  eleven: (chars: number) => (chars * 80) / 1e6,
  placeDetails: perThousand(20),
  nearby: perThousand(32),
  nearbyRated: perThousand(35),
  textSearch: perThousand(32),
  route: perThousand(5),
};

/** One paid call. */
export interface UsageRow {
  id?: string;
  uid: string;
  at: Date;
  provider: string;
  model: string;
  operation: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  characters?: number;
  requests?: number;
  cost: number;
  placeId?: string;
  requestId?: string;
  tier?: string;
}

/** weight scales guides per day; joined is how many days ago usage may start, and `days` how many it goes on for. */
export type UsageUser = { uid: string; weight: number; joined: number; premiumShare: number; days?: number };

/** From `aheadFrom` on, some of the guides find a text that was written ahead, so Claude isn't asked for one. */
export function generateUsage(users: UsageUser[], rand: () => number, { now = Date.now(), days = 90, idPrefix = '', aheadFrom = Infinity } = {}): UsageRow[] {
  const { between, int, pick } = helpers(rand);
  const rows: UsageRow[] = [];
  const last = days - 1;
  for (let day = last; day >= 0; day--) {
    const growth = 0.45 + (0.55 * (last - day)) / last; // usage ramps up over the period
    const date = new Date(now - day * 86_400_000);
    const weekend = [0, 6].includes(date.getUTCDay()) ? 1.5 : 1;
    for (const u of users) {
      if (day > u.joined || day <= u.joined - (u.days ?? Infinity)) continue;
      const moment = () => {
        const at = new Date(date);
        at.setUTCHours(int(7, 22), int(0, 59), int(0, 59), int(0, 999));
        return at;
      };
      const guides = Math.floor(u.weight * growth * weekend * between(0, 7) + rand());
      for (let g = 0; g < guides; g++) {
        const at = moment();
        if (at.getTime() > now) continue; // later today
        const placeId = `ChIJ${Array.from({ length: 23 }, () => pick('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'.split(''))).join('')}`;
        const premium = rand() < u.premiumShare;
        const call = { uid: u.uid, placeId, requestId: randomUUID() };
        const tier = premium ? 'premium' : 'standard';
        // What Claude finds on the web is read as input. Famous places get more searches and a longer guide.
        const [inputTokens, cachedInputTokens, outputTokens] = [int(8000, 13_000), rand() < 0.4 ? int(2000, 5000) : 0, int(520, 980)];
        const [searches, characters] = premium ? [int(4, 7), int(2900, 4000)] : [int(2, 4), int(2600, 3700)];
        const ahead = at.getTime() >= aheadFrom && rand() < 0.3;
        rows.push({ ...call, at, provider: 'google', model: 'places-details-enterprise', operation: 'place_details', requests: 1, cost: price.placeDetails(1) });
        if (!ahead) {
          const text = { ...call, at: new Date(at.getTime() + 300), provider: 'anthropic', operation: 'place_content', tier };
          rows.push(
            { ...text, model: 'claude-sonnet-5-6', inputTokens, cachedInputTokens, outputTokens, cost: price.sonnet(inputTokens, cachedInputTokens, outputTokens) },
            { ...text, model: 'web-search', requests: searches, cost: price.webSearch(searches) },
          );
        }
        rows.push(
          premium
            ? { ...call, at: new Date(at.getTime() + 9000), provider: 'elevenlabs', model: 'eleven_multilingual_v2', operation: 'tts', characters, requests: 1, cost: price.eleven(characters), tier }
            : { ...call, at: new Date(at.getTime() + 9000), provider: 'openai', model: 'tts-1-hd', operation: 'tts', characters, requests: 1, cost: price.tts1hd(characters), tier },
        );
      }
      // A plan for a day out takes a few questions, and people who make many guides make more plans.
      if (day < 16 && rand() < u.weight * 0.5) {
        for (let turn = int(2, 5), at = moment().getTime(); turn > 0 && at <= now; turn--, at += int(25, 90) * 1000) {
          const [inputTokens, outputTokens] = [int(1800, 5200), int(260, 820)];
          rows.push({ uid: u.uid, at: new Date(at), requestId: randomUUID(), provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'itinerary_chat', inputTokens, outputTokens, cost: price.sonnet(inputTokens, 0, outputTokens) });
        }
      }
    }
  }
  return rows.map((r) => ({ ...r, id: idPrefix + randomUUID() }));
}

/** Bulk insert (unnest) so the demo reset stays fast. */
export async function insertUsageRows(db: Pool | PoolClient, rows: UsageRow[]) {
  if (!rows.length) return 0;
  const col = <T>(f: (r: UsageRow) => T) => rows.map(f);
  await db.query(
    `insert into usage_events (id, uid, occurred_at, provider, model, operation, input_tokens, cached_input_tokens, output_tokens,
       characters, requests, cost_usd, place_id, request_id, tier, price_version)
     select *, $16 from unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[], $5::text[], $6::text[], $7::int[], $8::int[],
       $9::int[], $10::int[], $11::int[], $12::numeric[], $13::text[], $14::text[], $15::text[])`,
    [col((r) => r.id ?? randomUUID()), col((r) => r.uid), col((r) => r.at), col((r) => r.provider), col((r) => r.model), col((r) => r.operation),
      col((r) => r.inputTokens ?? 0), col((r) => r.cachedInputTokens ?? 0), col((r) => r.outputTokens ?? 0), col((r) => r.characters ?? 0), col((r) => r.requests ?? 0),
      col((r) => Math.round(r.cost * 1e6) / 1e6), col((r) => r.placeId ?? null), col((r) => r.requestId ?? null), col((r) => r.tier ?? null), PRICE_VERSION],
  );
  return rows.length;
}
