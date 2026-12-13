import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth.js';
import { many, one, pool, tx } from '../db.js';
import { notFound } from '../errors.js';
import { redis } from '../redis.js';
import {
  CATEGORIES, PHASES, createSchema, createTicket, listTickets, patchSchema, restoreTicket, snoozeTicket, summary, ticketDetail, updateTicket,
} from '../tickets.js';
import { parse } from '../validate.js';
import { conflict } from '../errors.js';

const id = z.object({ id: z.uuid() });

/** Idempotency-Key support: a retried create returns the original ticket instead of a duplicate. */
async function idempotent<T>(userId: string, key: unknown, run: () => Promise<T>): Promise<T> {
  if (typeof key !== 'string' || !key) return run();
  const rkey = `idem:${userId}:${key.slice(0, 100)}`;
  const claimed = await redis.set(rkey, '__pending__', 'EX', 86400, 'NX').catch(() => 'OK');
  if (claimed !== 'OK') {
    const prev = await redis.get(rkey);
    if (prev === '__pending__') throw conflict('This request is already in progress');
    return JSON.parse(prev!) as T;
  }
  try {
    const out = await run();
    await redis.set(rkey, JSON.stringify(out), 'EX', 86400).catch(() => {});
    return out;
  } catch (e) {
    await redis.del(rkey).catch(() => {});
    throw e;
  }
}

async function tzOf(userId: string) {
  return (await one<{ timezone: string }>(pool, 'select timezone from users where id = $1', [userId]))!.timezone;
}

export default async function ticketRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/tickets', async (req) => {
    const q = parse(z.object({
      phase: z.enum([...PHASES, 'missed']).optional(), category: z.enum(CATEGORIES).optional(), q: z.string().trim().max(200).optional(),
      due: z.enum(['missed', 'today', 'none']).optional(), includeClosed: z.stringbool().optional(),
    }), req.query);
    return { items: await listTickets(pool, req.user.id, await tzOf(req.user.id), q) };
  });

  app.get('/tickets/summary', async (req) => summary(pool, req.user.id, await tzOf(req.user.id)));

  app.post('/tickets', async (req, reply) => {
    const input = parse(createSchema, req.body);
    const t = await idempotent(req.user.id, req.headers['idempotency-key'], () => tx((c) => createTicket(c, req.user.id, input)));
    reply.code(201);
    return t;
  });

  app.get('/tickets/:id', async (req) => ticketDetail(pool, req.user.id, parse(id, req.params).id));

  /** Optimistic concurrency: pass `version` (or If-Match); a stale write gets 409 instead of silently overwriting. */
  app.patch('/tickets/:id', async (req) => {
    const { id: tid } = parse(id, req.params);
    const patch = parse(patchSchema, req.body);
    const ifMatch = req.headers['if-match'];
    if (patch.version === undefined && typeof ifMatch === 'string') patch.version = Number(ifMatch.replace(/"/g, ''));
    return tx((c) => updateTicket(c, req.user.id, tid, patch));
  });

  app.delete('/tickets/:id', async (req, reply) => {
    const { id: tid } = parse(id, req.params);
    await tx(async (c) => {
      const r = await c.query('update tickets set deleted_at = now(), updated_at = now() where id = $1 and owner_id = $2 and deleted_at is null', [tid, req.user.id]);
      if (!r.rowCount) throw notFound('Ticket');
      await c.query('delete from reminders where ticket_id = $1 and sent_at is null', [tid]);
    });
    reply.code(204);
  });

  app.post('/tickets/:id/restore', async (req) => {
    const { id: tid } = parse(id, req.params);
    return tx((c) => restoreTicket(c, req.user.id, tid));
  });

  app.post('/tickets/:id/snooze', async (req) => {
    const { id: tid } = parse(id, req.params);
    const { minutes } = parse(z.object({ minutes: z.number().int().min(1).max(1440).default(10) }), req.body ?? {});
    await tx((c) => snoozeTicket(c, req.user.id, tid, minutes));
    return { ok: true };
  });

  // ----- comments -----
  app.post('/tickets/:id/comments', async (req, reply) => {
    const { id: tid } = parse(id, req.params);
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(20_000) }), req.body);
    const out = await tx(async (c) => {
      if (!(await one(c, 'select 1 from tickets where id = $1 and owner_id = $2 and deleted_at is null', [tid, req.user.id]))) throw notFound('Ticket');
      const m = await one(c, 'insert into ticket_comments (ticket_id, author_id, body) values ($1,$2,$3) returning id, body, created_at', [tid, req.user.id, body]);
      await c.query("insert into ticket_activity (ticket_id, actor_id, action) values ($1,$2,'commented')", [tid, req.user.id]);
      await c.query('update tickets set updated_at = now() where id = $1', [tid]);
      return { ...m, author_name: req.user.name };
    });
    reply.code(201);
    return out;
  });

  // ----- checklist -----
  const owns = async (tid: string, uid: string) => {
    if (!(await one(pool, 'select 1 from tickets where id = $1 and owner_id = $2 and deleted_at is null', [tid, uid]))) throw notFound('Ticket');
  };

  app.post('/tickets/:id/checklist', async (req, reply) => {
    const { id: tid } = parse(id, req.params);
    const { text } = parse(z.object({ text: z.string().trim().min(1).max(300) }), req.body);
    await owns(tid, req.user.id);
    reply.code(201);
    return one(pool, `insert into ticket_checklist (ticket_id, text, position)
      values ($1, $2, (select coalesce(max(position), -1) + 1 from ticket_checklist where ticket_id = $1)) returning id, text, done, position`, [tid, text]);
  });

  app.patch('/tickets/:id/checklist/:itemId', async (req) => {
    const { id: tid, itemId } = parse(z.object({ id: z.uuid(), itemId: z.uuid() }), req.params);
    const b = parse(z.object({ done: z.boolean().optional(), text: z.string().trim().min(1).max(300).optional() }), req.body);
    await owns(tid, req.user.id);
    const row = await one(pool, `update ticket_checklist set done = coalesce($3, done), text = coalesce($4, text)
      where id = $1 and ticket_id = $2 returning id, text, done, position`, [itemId, tid, b.done ?? null, b.text ?? null]);
    if (!row) throw notFound('Checklist item');
    return row;
  });

  app.delete('/tickets/:id/checklist/:itemId', async (req, reply) => {
    const { id: tid, itemId } = parse(z.object({ id: z.uuid(), itemId: z.uuid() }), req.params);
    await owns(tid, req.user.id);
    await pool.query('delete from ticket_checklist where id = $1 and ticket_id = $2', [itemId, tid]);
    reply.code(204);
  });

  void many; // (kept import used by future list endpoints)
}
