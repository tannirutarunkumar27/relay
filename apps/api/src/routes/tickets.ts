import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireOrgRole, requireProjectRole } from '../auth.js';
import { many, one, readPool, tx } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { redis } from '../redis.js';
import { compile } from '../rql.js';
import {
  TICKET_SELECT, createSchema, createTicket, emit, moveTicket, patchSchema, ticketDetail, updateTicket,
} from '../tickets.js';
import { parse } from '../validate.js';

const id = z.object({ id: z.uuid() });

async function ticketOrg(req: FastifyRequest, ticketId: string, min: 'viewer' | 'member' = 'viewer') {
  const t = await one<{ org_id: string; project_id: string }>(readPool,
    'select org_id, project_id from tickets where id = $1 and deleted_at is null', [ticketId]);
  if (!t) throw notFound('Ticket');
  await requireOrgRole(req, t.org_id, min);
  return t;
}

/** Idempotency-Key support: replays the stored response for retried POSTs (safe client retries). */
async function idempotent<T>(req: FastifyRequest, run: () => Promise<T>): Promise<T> {
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !key) return run();
  const rkey = `idem:${req.user.id}:${key.slice(0, 100)}`;
  const claimed = await redis.set(rkey, '__pending__', 'EX', 86400, 'NX').catch(() => 'OK');
  if (claimed !== 'OK') {
    const prev = await redis.get(rkey);
    if (prev === '__pending__') throw conflict('A request with this Idempotency-Key is in progress');
    return JSON.parse(prev!) as T;
  }
  try {
    const res = await run();
    await redis.set(rkey, JSON.stringify(res), 'EX', 86400).catch(() => {});
    return res;
  } catch (e) {
    await redis.del(rkey).catch(() => {});
    throw e;
  }
}

export default async function ticketRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  /** Org-wide search with RQL. Keyset pagination for the default ordering, offset for custom orderings. */
  app.get('/orgs/:id/tickets', async (req) => {
    const { id: orgId } = parse(id, req.params);
    await requireOrgRole(req, orgId);
    const qs = parse(z.object({
      q: z.string().max(2000).default(''),
      limit: z.coerce.number().int().min(1).max(200).default(50),
      cursor: z.string().optional(),
      projectId: z.uuid().optional(),
    }), req.query);

    const base: unknown[] = [orgId];
    const where = ['t.org_id = $1', 't.deleted_at is null'];
    if (qs.projectId) { base.push(qs.projectId); where.push(`t.project_id = $${base.length}`); }
    const compiled = compile(qs.q, { userId: req.user.id, paramOffset: base.length });
    where.push(...compiled.where);
    const params = [...base, ...compiled.params];
    const customOrder = /order:/i.test(qs.q);

    let order = 't.created_at desc, t.id desc';
    let offset = 0;
    if (customOrder) {
      order = `${compiled.orderBy}, t.id`;
      offset = qs.cursor ? Number(Buffer.from(qs.cursor, 'base64url').toString()) || 0 : 0;
    } else if (qs.cursor) {
      const [ts, cid] = Buffer.from(qs.cursor, 'base64url').toString().split('|');
      if (!ts || !cid) throw badRequest('Invalid cursor');
      params.push(ts, cid);
      where.push(`(t.created_at, t.id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`);
    }
    params.push(qs.limit + 1);
    const rows = await many(readPool, `${TICKET_SELECT} where ${where.join(' and ')}
      order by ${order} limit $${params.length} offset ${offset}`, params);
    const hasMore = rows.length > qs.limit;
    const items = rows.slice(0, qs.limit);
    const last = items.at(-1);
    const nextCursor = !hasMore ? null : customOrder
      ? Buffer.from(String(offset + qs.limit)).toString('base64url')
      : Buffer.from(`${new Date(last.created_at).toISOString()}|${last.id}`).toString('base64url');
    return { items, nextCursor };
  });

  /** Kanban board: statuses with their tickets in rank order (optionally scoped to sprint or RQL filter). */
  app.get('/projects/:id/board', async (req) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId);
    const qs = parse(z.object({ sprintId: z.string().optional(), q: z.string().max(2000).default('') }), req.query);
    const params: unknown[] = [projectId];
    const where = ['t.project_id = $1', 't.deleted_at is null', "t.type <> 'epic'"];
    if (qs.sprintId === 'backlog') where.push('t.sprint_id is null');
    else if (qs.sprintId) { params.push(qs.sprintId); where.push(`t.sprint_id = $${params.length}`); }
    const compiled = compile(qs.q, { userId: req.user.id, paramOffset: params.length });
    where.push(...compiled.where);
    const [statuses, tickets] = await Promise.all([
      many(readPool, 'select * from statuses where project_id = $1 order by position', [projectId]),
      many(readPool, `${TICKET_SELECT} where ${where.join(' and ')} order by t.rank limit 2000`, [...params, ...compiled.params]),
    ]);
    return { columns: statuses.map((s) => ({ ...s, tickets: tickets.filter((t) => t.status_id === s.id) })) };
  });

  app.post('/projects/:id/tickets', async (req, reply) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId, 'member');
    const input = parse(createSchema, req.body);
    const ticket = await idempotent(req, () => tx((c) => createTicket(c, projectId, { id: req.user.id, source: 'user' }, input)));
    reply.code(201);
    return ticket;
  });

  app.get('/tickets/:id', async (req) => {
    const { id: ticketId } = parse(id, req.params);
    await ticketOrg(req, ticketId);
    return ticketDetail(readPool, ticketId);
  });

  /** Optimistic concurrency: pass `version` (or If-Match header); stale writes get 409 instead of lost updates. */
  app.patch('/tickets/:id', async (req) => {
    const { id: ticketId } = parse(id, req.params);
    await ticketOrg(req, ticketId, 'member');
    const patch = parse(patchSchema, req.body);
    const ifMatch = req.headers['if-match'];
    if (patch.version === undefined && typeof ifMatch === 'string') patch.version = Number(ifMatch.replace(/"/g, ''));
    return tx((c) => updateTicket(c, ticketId, { id: req.user.id, source: 'user' }, patch));
  });

  app.post('/tickets/:id/move', async (req) => {
    const { id: ticketId } = parse(id, req.params);
    await ticketOrg(req, ticketId, 'member');
    const b = parse(z.object({ statusId: z.uuid(), beforeId: z.uuid().optional(), afterId: z.uuid().optional() }), req.body);
    return tx((c) => moveTicket(c, ticketId, { id: req.user.id, source: 'user' }, b.statusId, b.beforeId, b.afterId));
  });

  app.post('/tickets/bulk', async (req) => {
    const b = parse(z.object({ ids: z.array(z.uuid()).min(1).max(200), patch: patchSchema.omit({ version: true }) }), req.body);
    const orgs = await many(readPool, 'select distinct org_id from tickets where id = any($1)', [b.ids]);
    for (const o of orgs) await requireOrgRole(req, o.org_id, 'member');
    // Bulk edits are all-or-nothing.
    const updated = await tx(async (c) => {
      const out = [];
      for (const tid of b.ids) out.push(await updateTicket(c, tid, { id: req.user.id, source: 'user' }, b.patch));
      return out;
    });
    return { updated: updated.length };
  });

  app.delete('/tickets/:id', async (req, reply) => {
    const { id: ticketId } = parse(id, req.params);
    const t = await ticketOrg(req, ticketId, 'member');
    await tx(async (c) => {
      await c.query('update tickets set deleted_at = now(), updated_at = now() where id = $1', [ticketId]);
      await c.query('insert into activity (org_id, ticket_id, actor_id, action) values ($1,$2,$3,$4)', [t.org_id, ticketId, req.user.id, 'deleted']);
      await emit(c, t.org_id, 'ticket.deleted', { ticketId, projectId: t.project_id, actor: { id: req.user.id } });
    });
    reply.code(204);
  });

  app.post('/tickets/:id/comments', async (req, reply) => {
    const { id: ticketId } = parse(id, req.params);
    const t = await ticketOrg(req, ticketId, 'member');
    const { body } = parse(z.object({ body: z.string().trim().min(1).max(50000) }), req.body);
    const comment = await idempotent(req, () => tx(async (c) => {
      const cm = (await one(c, 'insert into comments (ticket_id, author_id, body) values ($1,$2,$3) returning *', [ticketId, req.user.id, body]))!;
      await c.query('insert into watchers values ($1,$2) on conflict do nothing', [ticketId, req.user.id]);
      await c.query('insert into activity (org_id, ticket_id, actor_id, action) values ($1,$2,$3,$4)', [t.org_id, ticketId, req.user.id, 'commented']);
      // @mentions -> notifications (resolved by the worker)
      const mentions = [...body.matchAll(/@([\w.+-]+@[\w-]+\.[\w.]+)/g)].map((m) => m[1].toLowerCase());
      await emit(c, t.org_id, 'comment.created', { ticketId, commentId: cm.id, actor: { id: req.user.id, name: req.user.name }, mentions });
      return { ...cm, author_name: req.user.name };
    }));
    reply.code(201);
    return comment;
  });

  app.post('/tickets/:id/links', async (req, reply) => {
    const { id: ticketId } = parse(id, req.params);
    const t = await ticketOrg(req, ticketId, 'member');
    const b = parse(z.object({ toKey: z.string().regex(/^[A-Z][A-Z0-9]*-\d+$/), kind: z.enum(['blocks', 'relates', 'duplicates']) }), req.body);
    const [pkey, num] = b.toKey.split('-');
    const target = await one(app.db, `select t.id from tickets t join projects p on p.id = t.project_id
      where p.org_id = $1 and p.key = $2 and t.number = $3 and t.deleted_at is null`, [t.org_id, pkey, Number(num)]);
    if (!target) throw notFound(`Ticket ${b.toKey}`);
    if (target.id === ticketId) throw badRequest('Cannot link a ticket to itself');
    await app.db.query('insert into ticket_links (from_id, to_id, kind) values ($1,$2,$3) on conflict do nothing', [ticketId, target.id, b.kind]);
    reply.code(201);
    return { ok: true };
  });

  app.post('/tickets/:id/watch', async (req) => {
    const { id: ticketId } = parse(id, req.params);
    await ticketOrg(req, ticketId);
    const { watch } = parse(z.object({ watch: z.boolean() }), req.body);
    if (watch) await app.db.query('insert into watchers values ($1,$2) on conflict do nothing', [ticketId, req.user.id]);
    else await app.db.query('delete from watchers where ticket_id = $1 and user_id = $2', [ticketId, req.user.id]);
    return { watching: watch };
  });
}
