import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { hashPassword, requireAuth, signToken, verifyPassword } from '../auth.js';
import { many, one, tx } from '../db.js';
import { HttpError, conflict } from '../errors.js';
import { parse } from '../validate.js';

const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'org';

export default async function authRoutes(app: FastifyInstance) {
  // Tighter rate limit on credential endpoints (brute-force protection).
  const strict = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } };

  app.post('/auth/register', strict, async (req, reply) => {
    const body = parse(z.object({
      email: z.email().max(254),
      name: z.string().trim().min(1).max(100),
      password: z.string().min(8).max(200),
      orgName: z.string().trim().min(1).max(100).optional(),
    }), req.body);
    const hash = await hashPassword(body.password);
    const result = await tx(async (c) => {
      if (await one(c, 'select 1 from users where email = $1', [body.email])) throw conflict('Email already registered');
      const user = (await one(c, 'insert into users (email, name, password_hash) values ($1,$2,$3) returning id, email, name',
        [body.email, body.name, hash]))!;
      const orgName = body.orgName ?? `${body.name}'s workspace`;
      const org = (await one(c, `insert into organizations (name, slug) values ($1, $2 || '-' || substr(md5(random()::text), 1, 6))
        returning id, name, slug`, [orgName, slugify(orgName)]))!;
      await c.query("insert into memberships (org_id, user_id, role) values ($1, $2, 'owner')", [org.id, user.id]);
      return { user, org };
    });
    reply.code(201);
    return { token: signToken(result.user), user: result.user, orgs: [{ ...result.org, role: 'owner' }] };
  });

  app.post('/auth/login', strict, async (req) => {
    const body = parse(z.object({ email: z.email(), password: z.string().min(1) }), req.body);
    const u = await one(app.db, 'select id, email, name, password_hash from users where email = $1', [body.email]);
    // Constant-ish work whether or not the user exists, to avoid user enumeration via timing.
    const ok = await verifyPassword(body.password, u?.password_hash ?? '$2b$11$invalidinvalidinvalidinvalidinvalidinvalidinvalidinv');
    if (!u || !ok) throw new HttpError(401, 'invalid_credentials', 'Invalid email or password');
    const user = { id: u.id, email: u.email, name: u.name };
    return { token: signToken(user), user };
  });

  app.get('/me', { preHandler: requireAuth }, async (req) => {
    const orgs = await many(app.db, `select o.id, o.name, o.slug, m.role from memberships m
      join organizations o on o.id = m.org_id where m.user_id = $1 order by o.created_at`, [req.user.id]);
    return { user: req.user, orgs };
  });
}
