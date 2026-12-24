import pg from 'pg';

// numeric -> JS number. Costs are stored as numeric(14,6); doubles are plenty for display maths.
pg.types.setTypeParser(1700, (v) => Number(v));
// bigint (count(*), bigserial) -> number. Fine for this app's volumes.
pg.types.setTypeParser(20, (v) => Number(v));

const globalForPg = globalThis as unknown as { __wgaPool?: pg.Pool };

export function pool(): pg.Pool {
  if (!globalForPg.__wgaPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    globalForPg.__wgaPool = new pg.Pool({ connectionString, max: 10 });
  }
  return globalForPg.__wgaPool;
}

export type Queryable = Pick<pg.PoolClient, 'query'>;

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = pool(),
): Promise<T[]> {
  const res = await db.query<T>(text, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
  db: Queryable = pool(),
): Promise<T | undefined> {
  const rows = await query<T>(text, params, db);
  return rows[0];
}

export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * A transaction that changes what the pages show. It takes the row that counts such changes
 * (data_version, migration 006) before any other. Every one of them needs it in the end, and two that
 * hold each other's rows by then would wait for each other until Postgres cancels one.
 */
export const changeData = <T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> =>
  tx(async (client) => {
    await client.query('select 1 from data_version for update');
    return fn(client);
  });

export async function closePool() {
  await globalForPg.__wgaPool?.end();
  globalForPg.__wgaPool = undefined;
}
