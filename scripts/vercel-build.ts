// Runs before `next build` on Vercel (see vercel.json).
//
// The public demo's tables are rebuilt by the nightly reset, so a deploy that adds a migration would
// serve pages whose tables don't exist until the next morning. When a production build of the public
// demo finds migrations its database hasn't had, it does that reset now instead.
//
// PUBLIC_DEMO is the same guard the reset route uses, so this can never wipe real data. Preview builds
// share the demo's database, so they leave it alone.
import { closePool } from '../src/lib/db';
import { config } from '../src/lib/config';
import { migrate, pendingMigrations } from './migrate';
import { seedDemo } from './seed';

export async function prepareDemoDatabase({ log = console.log } = {}): Promise<'skipped' | 'current' | 'rebuilt'> {
  if (process.env.VERCEL_ENV !== 'production' || !config.publicDemo || !process.env.DATABASE_URL) {
    log('Not a production build of the public demo: leaving the database alone.');
    return 'skipped';
  }
  const pending = await pendingMigrations();
  if (!pending.length) {
    log('Demo database is up to date.');
    return 'current';
  }
  log(`Rebuilding the demo database for ${pending.join(', ')}`);
  await migrate({ reset: true, allowProductionReset: true, log });
  await seedDemo({ log: () => {} }); // its log includes a SCIM token, which doesn't belong in build output
  return 'rebuilt';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  prepareDemoDatabase()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1; // the build stops, and the version that is live now stays up
    })
    .finally(closePool);
}
