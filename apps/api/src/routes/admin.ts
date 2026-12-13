import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { generatePassword, hashPassword, requireAdmin } from '../auth.js';
import { many, one, pool } from '../db.js';
import { seedCategories } from '../categories.js';
import { HttpError, badRequest, conflict, notFound } from '../errors.js';
import { parse } from '../validate.js';

const username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,30}$/, '3-30 chars: letters, digits, . _ -');
const cols = `id, username::text as username, name, role, is_active, reminder_email::text as reminder_email, created_at,
  (select count(*)::int from tickets t where t.owner_id = users.id and t.deleted_at is null) as ticket_count`;

/** Admin only manages accounts; it never exposes anyone's tickets. */
export default async function adminRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAdmin);

  app.get('/admin/users', async () => ({ items: await many(pool, `select ${cols} from users order by created_at`) }));

  app.post('/admin/users', async (req, reply) => {
    const b = parse(z.object({ username, name: z.string().trim().min(1).max(80), role: z.enum(['admin', 'user']).default('user') }), req.body);
    if (await one(pool, 'select 1 from users where username = $1', [b.username])) throw conflict('That username is taken');
    const password = generatePassword();
    const u = await one(pool, `insert into users (username, name, role, password_hash) values ($1,$2,$3,$4) returning ${cols}`,
      [b.username, b.name, b.role, await hashPassword(password)]);
    await seedCategories(pool, (u as { id: string }).id);
    reply.code(201);
    return { user: u, temporaryPassword: password }; // shown once
  });

  app.patch('/admin/users/:id', async (req) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(80).optional(), isActive: z.boolean().optional(), role: z.enum(['admin', 'user']).optional() }), req.body);
    if (id === req.user.id && (b.isActive === false || b.role === 'user')) throw badRequest("You can't disable or demote your own account");
    const u = await one(pool, `update users set name = coalesce($2, name), is_active = coalesce($3, is_active), role = coalesce($4, role)
      where id = $1 returning ${cols}`, [id, b.name ?? null, b.isActive ?? null, b.role ?? null]);
    if (!u) throw notFound('User');
    return u;
  });

  app.post('/admin/users/:id/reset-password', async (req) => {
    const { id } = parse(z.object({ id: z.uuid() }), req.params);
    const password = generatePassword();
    const r = await pool.query('update users set password_hash = $2, password_changed_at = null where id = $1', [id, await hashPassword(password)]);
    if (!r.rowCount) throw notFound('User');
    return { temporaryPassword: password }; // shown once
  });

  void HttpError;
}
