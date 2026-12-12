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
  const app = await ready;
  app.server.emit('request', req, res);
}
