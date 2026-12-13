import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { HttpError } from '../errors.js';
import { pool } from '../db.js';
import { sendDueReminders } from '../reminders.js';
import { markMissed } from '../tickets.js';

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Called every minute by a scheduler (Supabase pg_cron → pg_net, or Vercel cron) with `Authorization: Bearer $CRON_SECRET`. */
export default async function internalRoutes(app: FastifyInstance) {
  app.get('/internal/remind', async (req) => {
    const secret = process.env.CRON_SECRET;
    const given = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
    if (!secret || !safeEqual(given, secret)) throw new HttpError(401, 'unauthorized', 'Invalid cron secret');
    const missed = await markMissed(pool);
    return { missed, ...(await sendDueReminders()) };
  });
}
