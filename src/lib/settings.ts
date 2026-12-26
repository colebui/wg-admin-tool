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
  /** World Guide's tokens, as its backend counts them: what one is worth, and what everyone may use up a month. Comes with its price list. */
  token_system: { version: string; usdPerToken: number; tokens: number; usd: number };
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
