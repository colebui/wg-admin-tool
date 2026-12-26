// Spending limits: what World Guide's backend may use up per day and per month, for AI and for Google.
// The backend enforces them itself. Past one it refuses new paid work until the next day or month, and
// guides that are already written keep opening. The console reads where they stand (adminApi GET /budget).
import { one } from './db';
import { getSetting } from './settings';
import { liveBackend, WorldGuideApiError } from './worldguide';

export interface Spent {
  spent: number;
  limit: number;
}
export interface Purse {
  day: Spent;
  month: Spent;
}
export type Limits =
  | { kind: 'known'; ai: Purse; google: Purse }
  /** missing: the live backend has no limits yet. unreachable: no answer. none: no backend is connected. */
  | { kind: 'missing' | 'unreachable' | 'none' };

/** From this share on, a limit is worth a warning. The backend writes an audit entry at half of one, here, and once it's reached. */
export const NEARLY = 0.8;

export type LimitState = 'fine' | 'near' | 'reached';
export const limitState = ({ spent, limit }: Spent): LimitState => (spent >= limit ? 'reached' : spent >= limit * NEARLY ? 'near' : 'fine');

/** Reads the backend's answer. Null when it isn't one. */
export function parseLimits(body: unknown): { ai: Purse; google: Purse } | null {
  const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
  const purse = (v: unknown): Purse | null => {
    const read = (p: unknown): Spent | null => {
      const { spentUsd, limitUsd } = (p ?? {}) as Record<string, unknown>;
      const [spent, limit] = [amount(spentUsd), amount(limitUsd)];
      return spent === null || limit === null ? null : { spent, limit };
    };
    const { day, month } = (v ?? {}) as Record<string, unknown>;
    const [d, m] = [read(day), read(month)];
    return d && m && { day: d, month: m };
  };
  const { ai, google } = (body ?? {}) as Record<string, unknown>;
  const [a, g] = [purse(ai), purse(google)];
  return a && g && { ai: a, google: g };
}

/** Made up, like everything else in the demo. What was spent against them is the demo's own usage. */
export const DEMO_LIMITS = { ai: { day: 28, month: 500 }, google: { day: 20, month: 200 } };
/** Google gives away this many calls of each kind a month. A kind is the last word of a model's name. */
export const FREE_CALLS = { essentials: 10_000, pro: 5_000, enterprise: 1_000 };

async function demoLimits(): Promise<Limits> {
  const row = await one<{ aiDay: number; aiMonth: number; googleDay: number; googleMonth: number }>(
    `select coalesce(sum(cost) filter (where provider <> 'google' and today), 0)::float8 as "aiDay",
            coalesce(sum(cost) filter (where provider <> 'google'), 0)::float8 as "aiMonth",
            coalesce(sum(cost) filter (where provider = 'google' and today), 0)::float8 as "googleDay",
            coalesce(sum(cost) filter (where provider = 'google'), 0)::float8 as "googleMonth"
       from (select provider, occurred_at >= date_trunc('day', now(), 'UTC') as today,
                    -- Usage rows carry the list price. Like the backend, the limit counts only what is past Google's free calls.
                    case when free is null then cost_usd
                         else cost_usd * greatest(0, least(requests, sum(requests) over (partition by model order by occurred_at, id) - free::int)) / greatest(requests, 1) end as cost
               from usage_events left join jsonb_each_text($1) as kinds(kind, free) on provider = 'google' and model like '%-' || kind
              where occurred_at >= date_trunc('month', now(), 'UTC')) x`,
    [FREE_CALLS],
  );
  const of = (spent: number, limit: number): Spent => ({ spent, limit });
  return {
    kind: 'known',
    ai: { day: of(row!.aiDay, DEMO_LIMITS.ai.day), month: of(row!.aiMonth, DEMO_LIMITS.ai.month) },
    google: { day: of(row!.googleDay, DEMO_LIMITS.google.day), month: of(row!.googleMonth, DEMO_LIMITS.google.month) },
  };
}

async function readLimits(): Promise<Limits> {
  const api = await liveBackend();
  if (!api) return (await getSetting('demo_data')) ? demoLimits() : { kind: 'none' };
  try {
    const limits = parseLimits(await api.budget());
    return limits ? { kind: 'known', ...limits } : { kind: 'unreachable' };
  } catch (err) {
    return { kind: err instanceof WorldGuideApiError && err.status === 404 ? 'missing' : 'unreachable' };
  }
}

const KEEP_MS = 30_000;
let last: { at: number; value: Promise<Limits> } | null = null;

/** Where the limits stand now. Asked at most every 30 seconds, whoever is looking, and never throws for a backend problem. */
export function spendingLimits(now = Date.now()): Promise<Limits> {
  if (last && now - last.at < KEEP_MS) return last.value;
  const value = readLimits();
  last = { at: now, value };
  value.catch(() => {
    if (last?.value === value) last = null;
  });
  return value;
}

export interface LimitNote {
  at: Date;
  purse: string;
  period: string;
  percent: number;
}

/** The last time the backend wrote down how much of a limit was used. */
export const lastLimitNote = () =>
  one<LimitNote>(
    `select occurred_at as at, details->>'purse' as purse, details->>'period' as period, (details->>'percent')::float8 as percent
       from app_audit_events where action in ('budget.warning', 'budget.reached') and details->>'percent' ~ '^[0-9]+$'
      order by occurred_at desc limit 1`,
  );
