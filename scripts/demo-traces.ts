// Adds fictional OpenTelemetry traces to an existing DEMO database (for example the wga_demo
// database seeded before tracing existed). `npm run db:reset` already includes them.
//
//   npm run demo:traces             # last 60 days, built from the usage rows already there
//   npm run demo:traces -- --clear  # remove them again, with the paid calls that came with them
//
// It refuses to run unless the database name contains "demo" (or you pass --force), so it can't
// mix fictional traces into a database that holds real World Guide data.
import './env';
import { pool, closePool } from '../src/lib/db';
import { recordAudit } from '../src/lib/audit';
import { DEMO_CALLS, DEMO_REVISIONS, seedDemoTraces } from './trace-gen';

async function main() {
  const args = process.argv.slice(2);
  const db = pool();
  const { rows } = await db.query<{ name: string }>('select current_database() as name');
  const name = rows[0]!.name;
  if (!/demo/i.test(name) && !args.includes('--force')) {
    throw new Error(`Database "${name}" doesn't look like a demo database. Point DATABASE_URL at the demo DB, or pass --force.`);
  }
  if (args.includes('--clear')) {
    const traces = await db.query('delete from traces where service_revision like $1', [DEMO_REVISIONS]);
    const calls = await db.query('delete from usage_events where id like $1', [`${DEMO_CALLS}%`]);
    console.log(`removed ${traces.rowCount} demo traces and ${calls.rowCount} paid calls from ${name}`);
    return;
  }
  const existing = await db.query('select 1 from traces where service_revision like $1 limit 1', [DEMO_REVISIONS]);
  if (existing.rowCount) throw new Error('Demo traces already exist. Run with --clear first to replace them.');
  const n = await seedDemoTraces(db);
  await recordAudit({ actorType: 'system', actorName: 'demo-traces', action: 'system.bootstrap', details: { note: 'Demo OpenTelemetry traces added', traces: n } });
  console.log(`added ${n} demo traces to ${name}`);
}

main().catch((err) => { console.error(err.message ?? err); process.exitCode = 1; }).finally(closePool);
