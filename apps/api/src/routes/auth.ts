import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashPassword, requireAuth, signToken, verifyPassword } from '../auth.js';
import { emailEnabled } from '../mailer.js';
import { pushEnabled } from '../push.js';
import { seedCategories } from '../categories.js';
import { one, pool } from '../db.js';
import { HttpError } from '../errors.js';
import { parse } from '../validate.js';

const tzSchema = z.string().refine((tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } }, 'Unknown time zone');
const publicUser = `id, username::text as username, name, role, reminder_email::text as reminder_email, email_reminders, timezone`;
const withServer = <T extends object>(u: T) => ({ ...u, email_available: emailEnabled(), push_available: pushEnabled() });
// Valid hash used to equalize timing when the username doesn't exist (prevents user enumeration).
const DUMMY_HASH = '$2b$11$xAQXBsCej9lx9h6..Gp7QuJqWriM2L9IvS7yreelmXeTbRr3PA0im';

export default async function authRoutes(app: FastifyInstance) {
  const strict = { config: { rateLimit: { max: 15, timeWindow: '1 minute' } } };

  app.post('/auth/login', strict, async (req) => {
    const body = parse(z.object({ username: z.string().trim().min(1).max(60), password: z.string().min(1).max(200) }), req.body);
    const u = await one(pool, `select ${publicUser}, password_hash, is_active from users where username = $1`, [body.username]);
    const ok = await verifyPassword(body.password, u?.password_hash ?? DUMMY_HASH);
    if (!u || !ok || !u.is_active) throw new HttpError(401, 'invalid_credentials', 'Wrong username or password');
    const { password_hash: _h, is_active: _a, ...user } = u;
    return { token: signToken(user), user: withServer(user) };
  });

  /** Open sign-up. Every account starts as a plain user with its own private tickets; admins are created by admins. */
  app.post('/auth/register', { config: { rateLimit: { max: 8, timeWindow: '10 minutes' } } }, async (req, reply) => {
    const b = parse(z.object({
      username: z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, '3-30 characters: letters, digits, . _ -'),
      name: z.string().trim().min(1).max(80),
      password: z.string().min(10, 'Use at least 10 characters').max(200),
    }), req.body);
    if (await one(pool, 'select 1 from users where username = $1', [b.username])) throw new HttpError(409, 'conflict', 'That username is taken');
    const user = (await one(pool, `insert into users (username, name, role, password_hash) values ($1,$2,'user',$3) returning ${publicUser}`,
      [b.username, b.name, await hashPassword(b.password)]))!;
    await seedCategories(pool, user.id);
    reply.code(201);
    return { token: signToken(user), user: withServer(user) };
  });

  app.get('/me', { preHandler: requireAuth }, async (req) => withServer((await one(pool, `select ${publicUser} from users where id = $1`, [req.user.id]))!));

  app.patch('/me', { preHandler: requireAuth }, async (req) => {
    const b = parse(z.object({
      name: z.string().trim().min(1).max(80).optional(),
      reminderEmail: z.union([z.email().max(254), z.literal('')]).optional(),
      timezone: tzSchema.optional(),
      emailReminders: z.boolean().optional(),
    }), req.body);
    return withServer((await one(pool, `update users set name = coalesce($2, name),
        reminder_email = case when $3::text is null then reminder_email when $3 = '' then null else $3::citext end,
        timezone = coalesce($4, timezone), email_reminders = coalesce($5, email_reminders) where id = $1 returning ${publicUser}`,
      [req.user.id, b.name ?? null, b.reminderEmail ?? null, b.timezone ?? null, b.emailReminders ?? null]))!);
  });

  app.post('/me/password', { preHandler: requireAuth, ...strict }, async (req) => {
    const b = parse(z.object({ current: z.string().min(1).max(200), next: z.string().min(10, 'Use at least 10 characters').max(200) }), req.body);
    const u = await one(pool, 'select password_hash from users where id = $1', [req.user.id]);
    if (!(await verifyPassword(b.current, u!.password_hash))) throw new HttpError(400, 'bad_request', 'Current password is wrong');
    await pool.query('update users set password_hash = $2, password_changed_at = now() where id = $1', [req.user.id, await hashPassword(b.next)]);
    return { ok: true };
  });
}
