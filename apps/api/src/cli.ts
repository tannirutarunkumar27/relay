import { migrate } from './migrate.js';
import { pool } from './db.js';
import { redis } from './redis.js';

// Usage: node dist/cli.js migrate|seed   (or: tsx src/cli.ts migrate|seed)
const cmd = process.argv[2];
try {
  if (cmd === 'migrate') await migrate();
  else if (cmd === 'seed') await (await import('./seed.js')).seed();
  else throw new Error('Usage: cli <migrate|seed>');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await pool.end();
  redis.disconnect();
}
