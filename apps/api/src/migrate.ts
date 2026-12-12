import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pool } from './db.js';

// Resolved from the working directory so it works under tsx (apps/api), Docker (/app) and serverless (repo root).
const dir = [process.env.MIGRATIONS_DIR, 'migrations', 'apps/api/migrations']
  .filter((d): d is string => !!d).map((d) => path.resolve(process.cwd(), d)).find((d) => existsSync(d))
  ?? path.resolve(process.cwd(), 'migrations');

/** Idempotent, ordered, transactional migrations guarded by an advisory lock (safe with N replicas). */
export async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('select pg_advisory_lock(727274)');
    await c.query('create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await c.query('select name from schema_migrations')).rows.map((r) => r.name));
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files) {
      if (done.has(f)) continue;
      const sql = await readFile(path.join(dir, f), 'utf8');
      await c.query('begin');
      try {
        await c.query(sql);
        await c.query('insert into schema_migrations(name) values ($1)', [f]);
        await c.query('commit');
        console.log(`applied ${f}`);
      } catch (e) {
        await c.query('rollback');
        throw e;
      }
    }
  } finally {
    await c.query('select pg_advisory_unlock(727274)').catch(() => {});
    c.release();
  }
}
