/**
 * Relay worker process: drains the transactional outbox continuously (LISTEN/NOTIFY wake-ups, 2 s poll fallback)
 * and runs the SLA scanner. Horizontally scalable: rows are claimed with FOR UPDATE SKIP LOCKED.
 * The same logic runs per-request on serverless deployments (see routes/internal.ts).
 */
import pg from 'pg';
import { config } from './config.js';
import { pool } from './db.js';
import { migrate } from './migrate.js';
import { redis } from './redis.js';
import { drain, log, scanSla } from './jobs.js';

let running = true;
let wake: () => void = () => {};

async function main() {
  await migrate();
  const listener = new pg.Client({ connectionString: config.DATABASE_URL });
  await listener.connect();
  await listener.query('listen outbox');
  listener.on('notification', () => wake());
  setInterval(scanSla, 30_000).unref();
  scanSla();
  log('worker started');

  while (running) {
    try {
      const n = await drain();
      if (n > 0) continue; // keep draining while there's backlog
    } catch (e) {
      log('drain error', { error: String(e) });
    }
    await new Promise<void>((r) => { wake = r; setTimeout(r, 2000); });
  }
  await listener.end();
  await pool.end();
  redis.disconnect();
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { running = false; wake(); });
main().catch((e) => { console.error(e); process.exit(1); });
