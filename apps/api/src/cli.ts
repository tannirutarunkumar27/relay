import { generatePassword, hashPassword } from './auth.js';
import { migrate } from './migrate.js';
import { one, pool } from './db.js';
import { seedCategories } from './categories.js';
import { redis } from './redis.js';

// node dist/cli.js migrate
// node dist/cli.js create-user <username> <admin|user> "<Full name>" [password]   (prints a generated password once)
const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === 'migrate') await migrate();
  else if (cmd === 'create-user') {
    const [username, role, name, given] = args;
    if (!username || !['admin', 'user'].includes(role) || !name) throw new Error('Usage: create-user <username> <admin|user> "<name>" [password]');
    const password = given ?? generatePassword();
    await migrate();
    const u = await one<{ id: string }>(pool, `insert into users (username, name, role, password_hash) values ($1,$2,$3,$4)
      on conflict (username) do update set name = excluded.name, role = excluded.role, password_hash = excluded.password_hash, is_active = true returning id`,
      [username.toLowerCase(), name, role, await hashPassword(password)]);
    await seedCategories(pool, u!.id);
    console.log(`${username} (${role}) ready` + (given ? '' : ` — password: ${password}`));
  } else throw new Error('Usage: cli <migrate|create-user>');
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await pool.end();
  redis.disconnect();
}
