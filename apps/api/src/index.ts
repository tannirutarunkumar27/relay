import { buildServer } from './server.js';
import { config } from './config.js';
import { pool } from './db.js';
import { redis } from './redis.js';
import { migrate } from './migrate.js';

const app = await buildServer();
if (process.env.MIGRATE_ON_BOOT !== 'false') await migrate();
await app.listen({ port: config.PORT, host: '0.0.0.0' });

// Graceful shutdown: stop accepting, drain in-flight requests, then close pools (zero-downtime rollouts).
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sig, async () => {
    app.log.info({ sig }, 'shutting down');
    const timer = setTimeout(() => process.exit(1), 15_000).unref();
    await app.close();
    await pool.end();
    redis.disconnect();
    clearTimeout(timer);
    process.exit(0);
  });
}
