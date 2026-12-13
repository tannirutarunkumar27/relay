import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import client from 'prom-client';
import { randomUUID } from 'node:crypto';
import { config } from './config.js';
import { pool } from './db.js';
import { HttpError } from './errors.js';
import { hasRedis, redis } from './redis.js';
import authRoutes from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import ticketRoutes from './routes/tickets.js';
import internalRoutes from './routes/internal.js';
import categoryRoutes from './routes/categories.js';
import pushRoutes from './routes/push.js';

declare module 'fastify' { interface FastifyInstance { db: typeof pool } }

client.collectDefaultMetrics({ prefix: 'relay_' });
const httpHist = new client.Histogram({
  name: 'relay_http_request_duration_seconds', help: 'HTTP latency',
  labelNames: ['method', 'route', 'status'], buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5],
});

export async function buildServer() {
  const app = Fastify({
    logger: config.NODE_ENV === 'test' ? false : { level: 'info', redact: ['req.headers.authorization'] },
    genReqId: (req) => (req.headers['x-request-id'] as string) || randomUUID(),
    trustProxy: true,
    bodyLimit: 1_048_576,
  });
  app.decorate('db', pool);

  await app.register(helmet, { contentSecurityPolicy: false });
  await app.register(cors, { origin: config.CORS_ORIGIN.split(','), credentials: true });
  await app.register(rateLimit, {
    max: config.RATE_LIMIT_PER_MIN, timeWindow: '1 minute', redis: hasRedis ? redis : undefined, // distributed limiter shared by all replicas
    keyGenerator: (req) => (req.headers.authorization?.slice(-24) ?? req.ip),
    skipOnError: true,
  });

  app.addHook('onSend', async (req, reply) => { reply.header('x-request-id', req.id); });
  app.addHook('onResponse', async (req, reply) => {
    httpHist.labels(req.method, req.routeOptions.url ?? 'unknown', String(reply.statusCode)).observe(reply.elapsedTime / 1000);
  });

  app.setErrorHandler((err: any, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.code, message: err.message, details: err.details });
    }
    if (err.statusCode === 429) return reply.code(429).send({ error: 'rate_limited', message: err.message });
    if (err.validation || err.code === 'FST_ERR_CTP_INVALID_JSON_BODY' || err.statusCode === 400) {
      return reply.code(400).send({ error: 'bad_request', message: err.message });
    }
    if (err.code === '22P02') return reply.code(400).send({ error: 'bad_request', message: 'Malformed identifier' });
    req.log.error(err);
    return reply.code(500).send({ error: 'internal', message: 'Something went wrong', requestId: req.id });
  });

  app.get('/healthz', async () => ({ ok: true }));
  app.get('/readyz', async (_req, reply) => {
    const checks = await Promise.allSettled([pool.query('select 1'), redis.ping()]);
    const [db, cache] = checks.map((c) => c.status === 'fulfilled');
    // Redis is a soft dependency: degraded but still ready without it.
    reply.code(db ? 200 : 503);
    return { db, redis: cache, status: db ? (cache ? 'ok' : 'degraded') : 'down' };
  });
  app.get('/metrics', async (_req, reply) => {
    reply.header('content-type', client.register.contentType);
    return client.register.metrics();
  });

  await app.register(async (api) => {
    await api.register(authRoutes);
    await api.register(adminRoutes);
    await api.register(categoryRoutes);
    await api.register(pushRoutes);
    await api.register(ticketRoutes);
    await api.register(internalRoutes);
  }, { prefix: '/api/v1' });

  return app;
}
