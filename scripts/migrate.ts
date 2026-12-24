// Applies db/migrations/*.sql in order, once each. `--reset` drops everything first (dev only).
import './env';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool, closePool } from '../src/lib/db';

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

if (import.meta.url === `file://${process.argv[1]}`) {
  migrate({ reset: process.argv.includes('--reset') })
    .then(() => console.log('migrations up to date'))
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(closePool);
}
