import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '../apps/api/src/server.js';
import { migrate } from '../apps/api/src/migrate.js';

let ready: Promise<FastifyInstance> | undefined;

/** One-time per cold start: migrate (advisory-locked), optionally seed the demo org, then build the Fastify app. */
async function init() {
  await migrate();
  if (process.env.SEED_DEMO === 'true') await (await import('../apps/api/src/seed.js')).seed();
  const app = await buildServer();
  await app.ready();
  return app;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  ready ??= init().catch((e) => { ready = undefined; throw e; }); // retry after a failed boot
  let app: FastifyInstance;
  try {
    app = await ready;
  } catch (e) {
    // Boot failed (typically the database is unreachable or rejected the credentials): answer with JSON, not a bare platform 500.
    console.error('boot failed:', e);
    res.statusCode = 503;
    res.setHeader('content-type', 'application/json');
    res.setHeader('retry-after', '10');
    res.end(JSON.stringify({ error: 'service_unavailable', message: 'The database is unavailable. Please try again shortly.' }));
    return;
  }
  app.server.emit('request', req, res);
}
