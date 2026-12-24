// ElevenLabs bills credits, not dollars: about one per character with the voice model World Guide uses.
import { one } from './db';
import type { Settings } from './settings';

/** Credits per character of eleven_multilingual_v2. A planning rate: check it against the real balance. */
export const CREDITS_PER_CHARACTER = 1;

/** The current credit month (UTC), for a plan that starts over on `resetDay`. */
export function creditPeriod(resetDay: number, now = new Date()): { since: Date; until: Date } {
  const at = (month: number) => {
    const lastDay = new Date(Date.UTC(now.getUTCFullYear(), month + 1, 0)).getUTCDate(); // the 31st becomes the 30th in June
    return new Date(Date.UTC(now.getUTCFullYear(), month, Math.min(resetDay, lastDay)));
  };
  const month = now.getUTCMonth();
  return at(month) <= now ? { since: at(month), until: at(month + 1) } : { since: at(month - 1), until: at(month) };
}

export interface CreditUse {
  credits: number;
  narrations: number;
  since: Date;
  until: Date;
  limit: number | null;
}

export async function elevenLabsCredits(plan: Settings['elevenlabs_credits'] | null): Promise<CreditUse> {
  const { since, until } = creditPeriod(plan?.resetDay ?? 1);
  const row = await one<{ characters: number; narrations: number }>(
    `select coalesce(sum(characters), 0)::int8 as characters, count(distinct request_id)::int as narrations
       from usage_events where provider = 'elevenlabs' and occurred_at >= $1`,
    [since],
  );
  return { credits: Math.round((row?.characters ?? 0) * CREDITS_PER_CHARACTER), narrations: row?.narrations ?? 0, since, until, limit: plan?.monthly ?? null };
}

/** Credits used by the end of the period if the rest goes like the start. Null in the first two days, when a guess is worth nothing. */
export function onPaceFor(use: Pick<CreditUse, 'credits' | 'since' | 'until'>, now = new Date()): number | null {
  const elapsed = now.getTime() - use.since.getTime();
  if (elapsed < 2 * 86_400_000) return null;
  return Math.round((use.credits / elapsed) * (use.until.getTime() - use.since.getTime()));
}
