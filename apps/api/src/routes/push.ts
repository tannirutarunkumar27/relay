import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { config } from '../config.js';
import { one, pool } from '../db.js';
import { HttpError } from '../errors.js';
import { pushEnabled, sendPushToUser } from '../push.js';
import { parse } from '../validate.js';

export default async function pushRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/push/status', async (req) => ({
    enabled: pushEnabled(), publicKey: pushEnabled() ? config.VAPID_PUBLIC_KEY : null,
    subscriptions: (await one<{ n: number }>(pool, 'select count(*)::int as n from push_subscriptions where user_id = $1', [req.user.id]))!.n,
  }));

  /** Registers (or re-assigns) this browser. The endpoint is unique, so signing in as someone else on a device moves it. */
  app.post('/push/subscribe', async (req, reply) => {
    if (!pushEnabled()) throw new HttpError(503, 'push_unavailable', 'Phone notifications are not set up on this server yet.');
    const b = parse(z.object({
      endpoint: z.url().max(2000).refine((u) => u.startsWith('https://'), 'Must be an https endpoint'),
      keys: z.object({ p256dh: z.string().min(10).max(300), auth: z.string().min(10).max(100) }),
    }), req.body);
    await pool.query(`insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) values ($1,$2,$3,$4,$5)
      on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
        user_agent = excluded.user_agent, failure_count = 0, failed_at = null`,
      [req.user.id, b.endpoint, b.keys.p256dh, b.keys.auth, String(req.headers['user-agent'] ?? '').slice(0, 300)]);
    reply.code(201);
    return { ok: true };
  });

  app.delete('/push/subscribe', async (req, reply) => {
    const { endpoint } = parse(z.object({ endpoint: z.string().max(2000) }), req.body);
    await pool.query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [endpoint, req.user.id]);
    reply.code(204);
  });

  app.post('/push/test', { config: { rateLimit: { max: 6, timeWindow: '1 minute' } } }, async (req) => {
    if (!pushEnabled()) throw new HttpError(503, 'push_unavailable', 'Phone notifications are not set up on this server yet.');
    const r = await sendPushToUser(pool, req.user.id, { title: 'Relay test', body: 'Phone notifications are working.', url: '/', tag: 'relay-test' }, { urgency: 'high', ttl: 120 });
    return r;
  });
}
