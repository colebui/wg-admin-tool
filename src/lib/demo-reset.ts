import 'server-only';
import { config } from './config';
import { migrate } from '../../scripts/migrate';
import { seedDemo } from '../../scripts/seed';

/** Wipes the public demo database and seeds a fresh fictional dataset. Only runs with PUBLIC_DEMO=true. */
export async function resetPublicDemo() {
  if (!config.publicDemo) throw new Error('resetPublicDemo only runs with PUBLIC_DEMO=true');
  const started = Date.now();
  await migrate({ reset: true, allowProductionReset: true, log: () => {} });
  await seedDemo({ log: () => {} });
  return { ok: true, ms: Date.now() - started };
}
