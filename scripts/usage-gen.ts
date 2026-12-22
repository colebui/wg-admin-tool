// Shared by seed.ts and sample-usage.ts: a seeded PRNG, the backend's price table, and a
// generator for realistic per-guide usage (Place Details -> Claude -> TTS).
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

// Prices mirror world-tour-guide functions/src/pricing.ts (PRICE_VERSION 2026-12-22).
export const PRICE_VERSION = '2026-12-22';
export const price = {
  sonnet: (input: number, cached: number, output: number) => ((input - cached) * 2 + cached * 0.1 + output * 10) / 1e6,
  tts1hd: (chars: number) => (chars * 30) / 1e6,
  eleven: (chars: number) => (chars * 0.08) / 1e3,
  placeDetails: (requests: number) => (requests * 20) / 1e3,
};

/** weight scales guides per day; joined is how many days ago usage may start. */
export type UsageUser = { uid: string; weight: number; joined: number; premiumShare: number };

export type UsageCols = ReturnType<typeof emptyCols>;
const emptyCols = () => ({
  id: [] as string[], uid: [] as string[], at: [] as Date[], provider: [] as string[], model: [] as string[], op: [] as string[],
  inT: [] as number[], cT: [] as number[], outT: [] as number[], chars: [] as number[], reqs: [] as number[], cost: [] as number[],
  place: [] as string[], request: [] as string[], tier: [] as (string | null)[],
});

export function generateUsage(users: UsageUser[], rand: () => number, { now = Date.now(), days = 90, idPrefix = '' } = {}) {
  const { between, int, pick } = helpers(rand);
  const cols = emptyCols();
  const push = (e: { uid: string; at: Date; provider: string; model: string; op: string; inT?: number; cT?: number; outT?: number; chars?: number; reqs?: number; cost: number; place: string; request: string; tier: string | null }) => {
    cols.id.push(idPrefix + randomUUID()); cols.uid.push(e.uid); cols.at.push(e.at); cols.provider.push(e.provider); cols.model.push(e.model);
    cols.op.push(e.op); cols.inT.push(e.inT ?? 0); cols.cT.push(e.cT ?? 0); cols.outT.push(e.outT ?? 0); cols.chars.push(e.chars ?? 0);
    cols.reqs.push(e.reqs ?? 0); cols.cost.push(Math.round(e.cost * 1e6) / 1e6); cols.place.push(e.place); cols.request.push(e.request); cols.tier.push(e.tier);
  };
  const last = days - 1;
  for (let day = last; day >= 0; day--) {
    const growth = 0.45 + (0.55 * (last - day)) / last; // usage ramps up over the period
    const date = new Date(now - day * 86_400_000);
    const weekend = [0, 6].includes(date.getUTCDay()) ? 1.5 : 1;
    for (const u of users) {
      if (day > u.joined) continue;
      const guides = Math.floor(u.weight * growth * weekend * between(0, 7));
      for (let g = 0; g < guides; g++) {
        const at = new Date(date);
        at.setUTCHours(int(7, 22), int(0, 59), int(0, 59), int(0, 999));
        if (at.getTime() > now) at.setTime(now - int(1, 3600) * 1000);
        const request = randomUUID();
        const place = `ChIJ${Array.from({ length: 23 }, () => pick('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-'.split(''))).join('')}`;
        const premium = rand() < u.premiumShare;
        const tier = premium ? 'premium' : 'standard';
        push({ uid: u.uid, at, provider: 'google', model: 'places-details-enterprise', op: 'place_details', reqs: 1, cost: price.placeDetails(1), place, request, tier: null });
        const inT = int(2300, 4200);
        const cT = rand() < 0.4 ? int(800, 1800) : 0;
        const outT = int(650, 1250);
        push({ uid: u.uid, at: new Date(at.getTime() + 300), provider: 'anthropic', model: 'claude-sonnet-5-6', op: 'place_content', inT, cT, outT, cost: price.sonnet(inT, cT, outT), place, request, tier });
        const chars = int(1800, 3600);
        const chunks = Math.ceil(chars / 4000);
        push(premium
          ? { uid: u.uid, at: new Date(at.getTime() + 9000), provider: 'elevenlabs', model: 'eleven_multilingual_v2', op: 'tts', chars, reqs: chunks, cost: price.eleven(chars), place, request, tier }
          : { uid: u.uid, at: new Date(at.getTime() + 9000), provider: 'openai', model: 'tts-1-hd', op: 'tts', chars, reqs: chunks, cost: price.tts1hd(chars), place, request, tier });
      }
    }
  }
  return cols;
}

export async function insertUsageCols(db: Pool | PoolClient, cols: UsageCols) {
  if (!cols.id.length) return 0;
  await db.query(
    `insert into usage_events (id, uid, occurred_at, provider, model, operation, input_tokens, cached_input_tokens, output_tokens,
       characters, requests, cost_usd, place_id, request_id, tier, price_version)
     select *, $16 from unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[], $5::text[], $6::text[], $7::int[], $8::int[],
       $9::int[], $10::int[], $11::int[], $12::numeric[], $13::text[], $14::text[], $15::text[])`,
    [cols.id, cols.uid, cols.at, cols.provider, cols.model, cols.op, cols.inT, cols.cT, cols.outT, cols.chars, cols.reqs, cols.cost,
      cols.place, cols.request, cols.tier, PRICE_VERSION],
  );
  return cols.id.length;
}
