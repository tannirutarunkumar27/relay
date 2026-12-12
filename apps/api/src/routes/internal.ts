import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { drain, scanSla } from '../jobs.js';

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Scheduler hook for serverless deployments (Vercel Schedules/Cron send `Authorization: Bearer $CRON_SECRET`). */
export default async function internalRoutes(app: FastifyInstance) {
  app.get('/internal/drain', async (req) => {
    const secret = process.env.CRON_SECRET;
    const given = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (!secret || !safeEqual(given, secret)) throw new HttpError(401, 'unauthorized', 'Invalid cron secret');
    const deadline = Date.now() + 10_000;
    let processed = 0;
    for (let n = 1; n > 0 && Date.now() < deadline; ) { n = await drain(); processed += n; }
    await scanSla();
    return { processed };
  });
}
