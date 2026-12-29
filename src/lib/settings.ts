import { one, query, type Queryable } from './db';

/** Small console settings, one row each (console_settings). */
export interface Settings {
  /**
   * Set by the demo seed and by nothing else. Demo personas can only sign in to a database that has it, and
   * a sync leaves such a database alone. So they can never open real data, whatever DEMO_LOGIN says.
   */
  demo_data: true;
  /** The last thing the demo seed writes. Without it, the seed was cut off (scripts/vercel-build.ts). */
  demo_complete: true;
  /** ElevenLabs credits the plan allows per month, and the day of the month it starts over. */
  elevenlabs_credits: { monthly: number; resetDay: number };
  /** World Guide's tokens, as its backend counts them. Comes with its price list. */
  token_system: TokenSystem;
  /** What goes into World Guide's risk score, as its backend has it. Comes with the scores. */
  risk_rules: RiskRules;
}

/** What someone pays for: nothing, World Guide Plus or World Guide Pro. */
export const PLANS = ['free', 'plus', 'pro'] as const;
export type Plan = (typeof PLANS)[number];
export const PLAN_LABEL: Record<Plan, string> = { free: 'Free', plus: 'Plus', pro: 'Pro' };

/** Tokens, and what the App Store charges for them. */
export interface Offer {
  name: string;
  tokens: number;
  usd: number;
}

export interface TokenSystem {
  version: string;
  /** What one stands for. */
  usdPerToken: number;
  /** Everyone gets these once. */
  startTokens: number;
  /** What each plan comes with every month. */
  plans: Partial<Record<Plan, Offer>>;
  /** What there is to buy on top. */
  packs: Offer[];
}

/**
 * For each sign, from which number on it gives how many points: { "4": 17, "9": 31 }. Then the most that all signs of a
 * kind give together, the score from which on something would happen, and how much of it has to come from what someone
 * does before that is a block. World Guide's repository is public and so is this one: the numbers are in neither.
 */
export interface RiskRules {
  points: Record<string, Record<string, number>>;
  most: Record<string, number>;
  levels: { check: number; block: number; review: number };
  blockNeeds: number;
}

export const getSetting = async <K extends keyof Settings>(key: K, db?: Queryable): Promise<Settings[K] | null> =>
  (await one<{ value: Settings[K] }>('select value from console_settings where key = $1', [key], db))?.value ?? null;

export const setSetting = <K extends keyof Settings>(key: K, value: Settings[K] | null, db?: Queryable) =>
  value === null
    ? query('delete from console_settings where key = $1', [key], db)
    : query(
        `insert into console_settings (key, value) values ($1, $2)
         on conflict (key) do update set value = excluded.value, updated_at = now()`,
        [key, JSON.stringify(value)],
        db,
      );
