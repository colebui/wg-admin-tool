// Applies db/migrations/*.sql in order, once each. `--reset` drops everything first (dev only).
import './env';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { pool, closePool } from '../src/lib/db';

export async function migrate({ reset = false, log = console.log, allowProductionReset = false } = {}) {
  const db = pool();
  if (reset) {
    if (process.env.NODE_ENV === 'production' && !allowProductionReset) throw new Error('Refusing to reset in production');
    await db.query('drop schema if exists public cascade; create schema public;');
    log('reset: dropped schema public');
  }
  await db.query(`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`);
  // Relative to the project root (npm scripts, tests and the deployed server all run from there).
  const dir = path.resolve(process.cwd(), 'db/migrations');
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  const done = new Set((await db.query<{ name: string }>('select name from schema_migrations')).rows.map((r) => r.name));
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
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
