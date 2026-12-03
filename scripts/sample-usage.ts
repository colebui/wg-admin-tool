// Adds fictional usage events for the app users already in the database (for example the
// handful of real users synced from adminApi before they've made many paid calls), so the
// dashboard has something to show in a demo. Every row's id starts with "sample-", so
//   npm run sample:usage -- --clear
// removes exactly these rows and nothing the sync pulled in.
//
//   npm run sample:usage                 # 90 days (capped at each user's sign-up date)
//   npm run sample:usage -- --days 30
//   npm run sample:usage -- --clear
import './env';
import { pool, closePool } from '../src/lib/db';
import { recordAudit } from '../src/lib/audit';
import { generateUsage, insertUsageCols, rng, type UsageUser } from './usage-gen';

export const SAMPLE_PREFIX = 'sample-';

export async function clearSampleUsage() {
  const r = await pool().query(`delete from usage_events where id like $1`, [`${SAMPLE_PREFIX}%`]);
  return r.rowCount ?? 0;
}

export async function addSampleUsage({ days = 90, now = Date.now() } = {}) {
  const db = pool();
  const existing = await db.query(`select 1 from usage_events where id like $1 limit 1`, [`${SAMPLE_PREFIX}%`]);
  if (existing.rowCount) throw new Error('Sample usage already exists. Run with --clear first to replace it.');

  const { rows } = await db.query<{ uid: string; created_at: Date; plan: string }>(
    `select uid, created_at, plan from app_users where not auth_deleted order by created_at, uid`,
  );
  if (!rows.length) throw new Error('No app users yet. Run npm run sync first.');

  const rand = rng(20261203);
  // Spread users from heavy to light so the per-user ranking is interesting.
  const weights = [1.6, 0.9, 0.5, 0.3, 0.15];
  const users: UsageUser[] = rows.map((u, i) => ({
    uid: u.uid,
    weight: weights[i % weights.length]! * (u.plan === 'subscriber' ? 1.5 : 1),
    joined: Math.max(0, Math.min(days - 1, Math.floor((now - u.created_at.getTime()) / 86_400_000))),
    premiumShare: u.plan === 'subscriber' ? 0.45 : 0.2,
  }));
  const cols = generateUsage(users, rand, { now, days, idPrefix: SAMPLE_PREFIX });
  const inserted = await insertUsageCols(db, cols);
  await recordAudit({
    actorType: 'system', actorName: 'sample-usage', action: 'system.bootstrap',
    details: { note: 'Sample usage added for existing app users', users: users.length, events: inserted, days },
  });
  return { users: users.length, events: inserted };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const daysArg = args.indexOf('--days');
  const days = daysArg >= 0 ? Number(args[daysArg + 1]) : 90;
  const run = args.includes('--clear')
    ? clearSampleUsage().then((n) => console.log(`removed ${n} sample usage events`))
    : (Number.isInteger(days) && days >= 2 && days <= 365
        ? addSampleUsage({ days }).then((r) => console.log(`added ${r.events} sample usage events for ${r.users} users`))
        : Promise.reject(new Error('--days must be a whole number from 2 to 365')));
  run.catch((err) => { console.error(err.message ?? err); process.exitCode = 1; }).finally(closePool);
}
