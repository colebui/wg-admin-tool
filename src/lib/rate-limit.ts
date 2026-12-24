import 'server-only';
import { headers } from 'next/headers';
import { config } from './config';
import { hmac } from './crypto';
import { one, query } from './db';
import { clientIp } from './request';

export const LIMITS = {
  /** Demo persona and Microsoft sign-ins per visitor, and the failed ones that are written down. */
  signIn: { limit: 10, windowSec: 60 },
  /** Server actions (budgets, trial resets, role changes...) per visitor. */
  write: { limit: 30, windowSec: 60 },
  /** The search panel asks again after every pause in typing. */
  search: { limit: 120, windowSec: 60 },
  /** Audit entries for opening something. Past this the pages still open, without another entry. */
  view: { limit: 30, windowSec: 60 },
} as const;

export type LimitName = keyof typeof LIMITS;

/**
 * Counts one hit for `who` in `bucket` and says whether it is still within the limit.
 * `who` is HMAC'd with SESSION_SECRET before it's stored, so raw IPs never reach the database.
 */
export async function hit(bucket: LimitName, who: string, now = new Date()): Promise<boolean> {
  const { limit, windowSec } = LIMITS[bucket];
  const key = `${bucket}:${hmac(config.sessionSecret, who)}`;
  const windowStart = new Date(Math.floor(now.getTime() / (windowSec * 1000)) * windowSec * 1000);
  const row = await one<{ hits: number }>(
    `insert into rate_limits (key, window_start, hits) values ($1, $2, 1)
     on conflict (key, window_start) do update set hits = rate_limits.hits + 1
     returning hits`,
    [key, windowStart],
  );
  // Prune against the same clock as the hits. Using the database's clock here deleted the test's own windows now and then.
  if (Math.random() < 0.02) await query('delete from rate_limits where window_start < $1', [new Date(now.getTime() - 3600_000)]);
  return (row?.hits ?? 1) <= limit;
}

/** Rate-limits the current request. Only active in the public demo; always allows otherwise. */
export async function allowRequest(bucket: LimitName, h?: Headers): Promise<boolean> {
  if (!config.publicDemo) return true;
  return hit(bucket, clientIp(h ?? (await headers())) ?? 'unknown');
}
