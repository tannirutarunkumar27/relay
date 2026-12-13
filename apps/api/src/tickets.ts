import type { PoolClient } from 'pg';
import { z } from 'zod';
import { many, one, type Db } from './db.js';
import { badRequest, conflict, notFound } from './errors.js';
import { coalesceActivity } from './activity.js';
import { resolveCategoryId } from './categories.js';

export const PHASES = ['open', 'in_progress', 'done', 'closed'] as const;
const phase = z.enum(PHASES);
const priority = z.enum(['urgent', 'high', 'medium', 'low']);

const fields = {
  title: z.string().trim().min(1).max(300),
  description: z.string().max(50_000),
  phase,
  priority,
  categoryId: z.uuid(),
  dueAt: z.iso.datetime({ offset: true }).nullable(),
  remindBefore: z.array(z.number().int().min(0).max(60 * 24 * 30)).max(8),
  linkUrl: z.string().trim().max(2000).regex(/^https?:\/\//i, 'Must start with http:// or https://').nullable(),
};

export const createSchema = z.object({
  title: fields.title,
  description: fields.description.default(''),
  phase: fields.phase.default('open'),
  priority: fields.priority.default('medium'),
  categoryId: fields.categoryId.optional(),
  dueAt: fields.dueAt.optional(),
  remindBefore: fields.remindBefore.default([1440, 60, 10, 0]),
  linkUrl: fields.linkUrl.optional(),
  checklist: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
});
export const patchSchema = z.object(fields).partial().extend({ version: z.number().int().optional() });
export type CreateInput = z.infer<typeof createSchema>;
export type PatchInput = z.infer<typeof patchSchema>;

const COLUMN: Record<string, string> = {
  title: 'title', description: 'description', phase: 'phase', priority: 'priority', categoryId: 'category_id',
  dueAt: 'due_at', remindBefore: 'remind_before', linkUrl: 'link_url',
};

export const TICKET_SELECT = `
  select t.id, t.number, 'TKT-' || t.number as key, t.title, t.description, t.phase, t.priority, t.category_id, cat.name as category_name, cat.color as category_color, cat.emoji as category_emoji, cat.slug as category_slug,
         t.due_at, t.remind_before, t.link_url, t.done_at, t.closed_at, t.missed_at, t.version, t.created_at, t.updated_at,
         (t.phase in ('open', 'in_progress') and t.due_at is not null and t.due_at < now()) as is_missed,
         case when t.phase in ('open', 'in_progress') and t.due_at < now() then floor(extract(epoch from (now() - t.due_at)) / 60)::int end as late_minutes,
         (select count(*)::int from ticket_checklist c where c.ticket_id = t.id) as checklist_total,
         (select count(*)::int from ticket_checklist c where c.ticket_id = t.id and c.done) as checklist_done,
         (select count(*)::int from ticket_comments m where m.ticket_id = t.id) as comment_count
    from tickets t join categories cat on cat.id = t.category_id`;

async function logActivity(db: Db, ticketId: string, actorId: string, action: string, changes: object = {}) {
  await db.query('insert into ticket_activity (ticket_id, actor_id, action, changes) values ($1,$2,$3,$4)', [ticketId, actorId, action, changes]);
}

/** Rebuilds the not-yet-sent reminders from due_at + offsets. Reminders already sent stay sent unless their time moved. */
export async function syncReminders(db: Db, ticketId: string) {
  await db.query('delete from reminders where ticket_id = $1 and sent_at is null and offset_min >= 0', [ticketId]);
  await db.query(`
    insert into reminders (ticket_id, offset_min, fire_at)
    select t.id, o, t.due_at - make_interval(mins => o) from tickets t, unnest(t.remind_before) as o
     where t.id = $1 and t.due_at is not null and t.phase in ('open', 'in_progress') and t.deleted_at is null
       and t.due_at - make_interval(mins => o) > now() - interval '1 minute'
    on conflict (ticket_id, offset_min) do update
      set sent_at = case when reminders.fire_at = excluded.fire_at then reminders.sent_at end,
          fire_at = excluded.fire_at,
          attempts = case when reminders.fire_at = excluded.fire_at then reminders.attempts else 0 end,
          last_error = case when reminders.fire_at = excluded.fire_at then reminders.last_error end`, [ticketId]);
}

export async function getTicket(db: Db, ownerId: string, id: string) {
  return one(db, `${TICKET_SELECT} where t.id = $1 and t.owner_id = $2 and t.deleted_at is null`, [id, ownerId]);
}

export async function createTicket(c: PoolClient, ownerId: string, input: CreateInput) {
  const categoryId = await resolveCategoryId(c, ownerId, input.categoryId);
  const { ticket_seq } = (await one<{ ticket_seq: number }>(c, 'update users set ticket_seq = ticket_seq + 1 where id = $1 returning ticket_seq', [ownerId]))!;
  const now = new Date().toISOString();
  const row = (await one<{ id: string }>(c, `
    insert into tickets (owner_id, number, title, description, phase, priority, category_id, due_at, remind_before, link_url, done_at, closed_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [ownerId, ticket_seq, input.title, input.description, input.phase, input.priority, categoryId, input.dueAt ?? null,
     [...new Set(input.remindBefore)].sort((a, b) => b - a), input.linkUrl ?? null,
     input.phase === 'done' || input.phase === 'closed' ? now : null, input.phase === 'closed' ? now : null]))!;
  for (const [i, text] of input.checklist.entries()) {
    await c.query('insert into ticket_checklist (ticket_id, text, position) values ($1,$2,$3)', [row.id, text, i]);
  }
  await logActivity(c, row.id, ownerId, 'created');
  await syncReminders(c, row.id);
  return getTicket(c, ownerId, row.id);
}

export async function updateTicket(c: PoolClient, ownerId: string, id: string, patch: PatchInput) {
  const cur = await one(c, 'select * from tickets where id = $1 and owner_id = $2 and deleted_at is null for update', [id, ownerId]);
  if (!cur) throw notFound('Ticket');
  if (patch.version !== undefined && patch.version !== cur.version) {
    throw conflict('This ticket was changed somewhere else. Reload to see the latest.', { currentVersion: cur.version });
  }
  if (patch.categoryId !== undefined) patch.categoryId = await resolveCategoryId(c, ownerId, patch.categoryId);
  const sets: string[] = [];
  const vals: unknown[] = [];
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, col] of Object.entries(COLUMN)) {
    let next = (patch as Record<string, unknown>)[k];
    if (next === undefined) continue;
    if (k === 'remindBefore') next = [...new Set(next as number[])].sort((a, b) => b - a);
    const prev = cur[col];
    const norm = (v: unknown) => (v instanceof Date ? v.getTime() : k === 'dueAt' && typeof v === 'string' ? new Date(v).getTime() : JSON.stringify(v));
    if (norm(prev) === norm(next)) continue;
    vals.push(next);
    sets.push(`${col} = $${vals.length}`);
    changes[k] = { from: prev instanceof Date ? prev.toISOString() : prev, to: next };
  }
  if (changes.phase) {
    const to = changes.phase.to as string;
    if (to === 'open' || to === 'in_progress') sets.push('done_at = null', 'closed_at = null');
    if (to === 'done') sets.push('done_at = coalesce(done_at, now())', 'closed_at = null');
    if (to === 'closed') sets.push('done_at = coalesce(done_at, now())', 'closed_at = now()');
  }
  if (!sets.length) return getTicket(c, ownerId, id);
  vals.push(id);
  await c.query(`update tickets set ${sets.join(', ')}, version = version + 1, updated_at = now() where id = $${vals.length}`, vals);
  const logged: Record<string, { from: unknown; to: unknown }> = { ...changes };
  if (changes.categoryId) {
    const names = await many<{ id: string; name: string }>(c, 'select id, name from categories where id = any($1::uuid[])', [[changes.categoryId.from, changes.categoryId.to]]);
    const nm = (v: unknown) => names.find((n) => n.id === v)?.name ?? null;
    delete logged.categoryId;
    logged.category = { from: nm(changes.categoryId.from), to: nm(changes.categoryId.to) };
  }
  await logActivity(c, id, ownerId, changes.phase ? 'phase' : 'updated', logged);
  if (changes.dueAt || changes.remindBefore || changes.phase) await syncReminders(c, id);
  if (changes.dueAt || changes.phase) {
    // A new future deadline, or finishing the ticket, ends the "missed" state.
    await c.query(`update tickets set missed_at = null where id = $1 and missed_at is not null
                   and (phase not in ('open', 'in_progress') or due_at is null or due_at >= now())`, [id]);
  }
  return getTicket(c, ownerId, id);
}

/** Stamps tickets whose deadline passed while still open (once) and logs it. Called by the minute job. */
export async function markMissed(db: Db): Promise<number> {
  const r = await db.query(`
    with m as (update tickets set missed_at = now()
                where deleted_at is null and phase in ('open', 'in_progress') and due_at < now() and missed_at is null returning id)
    insert into ticket_activity (ticket_id, actor_id, action) select id, null, 'missed' from m`);
  return r.rowCount ?? 0;
}

export async function restoreTicket(c: PoolClient, ownerId: string, id: string) {
  const r = await c.query('update tickets set deleted_at = null, updated_at = now() where id = $1 and owner_id = $2 and deleted_at is not null', [id, ownerId]);
  if (!r.rowCount) throw notFound('Ticket');
  await logActivity(c, id, ownerId, 'restored');
  await syncReminders(c, id);
  return getTicket(c, ownerId, id);
}

/** "Remind me again in N minutes" without touching the deadline. */
export async function snoozeTicket(c: PoolClient, ownerId: string, id: string, minutes: number) {
  const t = await getTicket(c, ownerId, id);
  if (!t) throw notFound('Ticket');
  if (t.phase === 'done' || t.phase === 'closed') throw badRequest('Only open tickets can be snoozed');
  await c.query(`insert into reminders (ticket_id, offset_min, fire_at) values ($1, $2, now() + make_interval(mins => $3))
                 on conflict (ticket_id, offset_min) do update set fire_at = excluded.fire_at, sent_at = null, attempts = 0, last_error = null`,
    [id, -minutes, minutes]);
  await logActivity(c, id, ownerId, 'snoozed', { minutes });
  return t;
}

export async function ticketDetail(db: Db, ownerId: string, id: string) {
  const ticket = await getTicket(db, ownerId, id);
  if (!ticket) throw notFound('Ticket');
  const [checklist, comments, activity] = await Promise.all([
    many(db, 'select id, text, done, position from ticket_checklist where ticket_id = $1 order by position, created_at', [id]),
    many(db, `select m.id, m.body, m.created_at, u.name as author_name from ticket_comments m
              left join users u on u.id = m.author_id where m.ticket_id = $1 order by m.created_at`, [id]),
    many(db, 'select id, action, changes, created_at from ticket_activity where ticket_id = $1 order by id desc limit 100', [id]),
  ]);
  return { ...ticket, checklist, comments, activity: coalesceActivity(activity) };
}

export interface ListFilter { phase?: string; categoryId?: string; q?: string; due?: string; includeClosed?: boolean }

export async function listTickets(db: Db, ownerId: string, tz: string, f: ListFilter) {
  const params: unknown[] = [ownerId];
  const where = ['t.owner_id = $1', 't.deleted_at is null'];
  const p = (v: unknown) => { params.push(v); return `$${params.length}`; };
  if (f.phase === 'missed') where.push("t.phase in ('open','in_progress') and t.due_at < now()");
  else if (f.phase) where.push(`t.phase = ${p(f.phase)}`);
  else if (!f.includeClosed) where.push("t.phase <> 'closed'");
  if (f.categoryId) where.push(`t.category_id = ${p(f.categoryId)}`);
  if (f.q) where.push(`(t.title ilike ${p(`%${f.q}%`)} or t.description ilike ${p(`%${f.q}%`)} or ('TKT-' || t.number) ilike ${p(`%${f.q}%`)})`);
  if (f.due === 'missed') where.push("t.due_at < now() and t.phase in ('open','in_progress')");
  if (f.due === 'today') where.push(`(t.due_at at time zone ${p(tz)})::date = (now() at time zone ${p(tz)})::date`);
  if (f.due === 'none') where.push('t.due_at is null');
  return many(db, `${TICKET_SELECT} where ${where.join(' and ')}
    order by (t.phase in ('done','closed')), t.due_at nulls last, t.created_at desc limit 500`, params);
}

export async function summary(db: Db, ownerId: string, tz: string) {
  const counts = await one(db, `
    select count(*) filter (where phase in ('open','in_progress') and due_at < now())::int as missed,
           count(*) filter (where phase in ('open','in_progress') and due_at >= now()
                            and (due_at at time zone $2)::date = (now() at time zone $2)::date)::int as today,
           count(*) filter (where phase in ('open','in_progress') and due_at >= now() and due_at < now() + interval '7 days')::int as next7,
           count(*) filter (where phase = 'open')::int as open,
           count(*) filter (where phase = 'in_progress')::int as in_progress,
           count(*) filter (where phase = 'done')::int as done,
           count(*) filter (where phase = 'closed')::int as closed
      from tickets where owner_id = $1 and deleted_at is null`, [ownerId, tz]);
  const next = await one(db, `${TICKET_SELECT} where t.owner_id = $1 and t.deleted_at is null and t.phase in ('open','in_progress')
                              and t.due_at >= now() order by t.due_at limit 1`, [ownerId]);
  return { ...counts, next };
}
