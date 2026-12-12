import pg from 'pg';
import { config } from './config.js';

// numeric -> number, bigint -> number (safe for our id ranges)
pg.types.setTypeParser(1700, (v) => Number(v));
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: config.DB_POOL_MAX,
  idleTimeoutMillis: 30_000,
  statement_timeout: 10_000,
  ssl: config.DB_SSL ? { rejectUnauthorized: false } : undefined,
});

/** Read pool: points at a replica when configured, otherwise the primary. */
export const readPool = config.DATABASE_REPLICA_URL
  ? new pg.Pool({ connectionString: config.DATABASE_REPLICA_URL, max: config.DB_POOL_MAX, ssl: config.DB_SSL ? { rejectUnauthorized: false } : undefined })
  : pool;

export type Db = pg.Pool | pg.PoolClient;

export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await fn(client);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function one<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> {
  const r = await db.query(sql, params);
  return r.rows[0] as T | undefined;
}

export async function many<T = any>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  const r = await db.query(sql, params);
  return r.rows as T[];
}
