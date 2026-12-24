// ElevenLabs bills credits, not dollars. What it charged for a narration comes back with the audio, and
// the backend notes it on the trace (wg.tts.credits, from release 2.1.0). Without that it is estimated.
import { one } from './db';
import type { Settings } from './settings';

/** Credits per character of eleven_multilingual_v2, at most. Some plans pay half. */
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
  /** How many of those have ElevenLabs' own count. The rest are estimated from their characters. */
  counted: number;
  since: Date;
  until: Date;
  limit: number | null;
}

export async function elevenLabsCredits(plan: Settings['elevenlabs_credits'] | null): Promise<CreditUse> {
  const { since, until } = creditPeriod(plan?.resetDay ?? 1);
  const row = await one<{ credits: number; narrations: number; counted: number }>(
    `select coalesce(sum(coalesce(real.credits, u.characters * $2)), 0)::float8 as credits,
            count(distinct u.request_id)::int as narrations, count(distinct u.request_id) filter (where real.credits is not null)::int as counted
       from usage_events u
       left join lateral (
         select sum((s.attributes->>'wg.tts.credits')::float8) as credits
           from traces t join trace_spans s using (trace_id)
          where t.request_id = u.request_id and s.step = 'tts' and s.depth = 1 and jsonb_typeof(s.attributes->'wg.tts.credits') = 'number'
       ) real on true
      where u.provider = 'elevenlabs' and u.occurred_at >= $1`,
    [since, CREDITS_PER_CHARACTER],
  );
  return { credits: Math.round(row!.credits), narrations: row!.narrations, counted: row!.counted, since, until, limit: plan?.monthly ?? null };
}

/** Credits used by the end of the period if the rest goes like the start. Null in the first two days, when a guess is worth nothing. */
export function onPaceFor(use: Pick<CreditUse, 'credits' | 'since' | 'until'>, now = new Date()): number | null {
  const elapsed = now.getTime() - use.since.getTime();
  if (elapsed < 2 * 86_400_000) return null;
  return Math.round((use.credits / elapsed) * (use.until.getTime() - use.since.getTime()));
}
