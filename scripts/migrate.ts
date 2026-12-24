// Applies db/migrations/*.sql in order, once each.
//
//   npm run db:migrate                       # what's new in db/migrations
//   npm run db:reset                         # drops everything first and seeds the demo dataset (dev only)
//   npm run db:reset -- --drop <database>    # the same for a database that isn't marked as demo data
import './env';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool, closePool } from '../src/lib/db';
import { isMain } from './main';

// Relative to the project root (npm scripts, tests and the deployed server all run from there).
const DIR = path.resolve(process.cwd(), 'db/migrations');

/** Migrations this database hasn't had yet, in order. All of them on an empty database. */
export async function pendingMigrations(): Promise<string[]> {
  const db = pool();
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.sql')).sort();
  const known = await db.query<{ t: string | null }>(`select to_regclass('public.schema_migrations') as t`);
  if (!known.rows[0]!.t) return files;
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name));
  return files.filter((f) => !done.has(f));
}

export async function migrate({ reset = false, log = console.log, allowProductionReset = false } = {}) {
  const db = pool();
  if (reset) {
    if (process.env.NODE_ENV === 'production' && !allowProductionReset) throw new Error('Refusing to reset in production');
    await db.query('drop schema if exists public cascade; create schema public;');
    log('reset: dropped schema public');
  }
  await db.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  for (const file of await pendingMigrations()) {
    const sql = await readFile(path.join(DIR, file), 'utf8');
    const client = await db.connect();
    try {
      await client.query('begin');
      await client.query(sql);
      await client.query('insert into schema_migrations (name) values ($1)', [file]);
      await client.query('commit');
      log(`applied ${file}`);
    } catch (err) {
      await client.query('rollback');
      throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
    } finally {
      client.release();
    }
  }
}

/** The database's name when it holds rows and isn't marked as demo data: nothing here could bring them back. Otherwise null. */
export async function holdsRealData(): Promise<string | null> {
  const db = pool();
  const [here] = (await db.query<{ name: string; tables: string[] }>(`select current_database() as name, array(select tablename::text from pg_tables where schemaname = 'public') as tables`)).rows;
  const any = async (table: string, where = 'true') => here!.tables.includes(table) && Boolean((await db.query(`select 1 from ${table} where ${where} limit 1`)).rowCount);
  if (await any('console_settings', `key = 'demo_data'`)) return null;
  return (await any('admins')) || (await any('app_users')) || (await any('usage_events')) ? here!.name : null;
}

async function main(args: string[]) {
  const reset = args.includes('--reset');
  const real = reset ? await holdsRealData() : null;
  if (real && args[args.indexOf('--drop') + 1] !== real) {
    throw new Error(`Nothing was changed. The database "${real}" holds data and isn't marked as a demo, and a reset would delete all of it.\nPoint DATABASE_URL at another database, or run: npm run db:reset -- --drop ${real}`);
  }
  await migrate({ reset });
  console.log('migrations up to date');
  if (args.includes('--seed')) await (await import('./seed')).seedDemo();
}

if (isMain(import.meta.url)) {
  main(process.argv.slice(2))
    .catch((err) => {
      console.error((err as Error).message || err); // no database at two addresses: an error without a message
      process.exitCode = 1;
    })
    .finally(closePool);
}
