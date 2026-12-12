import type { PoolClient } from 'pg';
import { z } from 'zod';
import { many, one, type Db } from './db.js';
import { badRequest, conflict, notFound } from './errors.js';

export const TICKET_SELECT = `
  select t.id, t.org_id, t.project_id, t.number, p.key || '-' || t.number as key, p.key as project_key,
         t.type, t.title, t.description, t.status_id, s.name as status_name, s.category as status_category,
         t.priority, t.assignee_id, a.name as assignee_name, a.email as assignee_email,
         t.reporter_id, r.name as reporter_name, t.parent_id, t.sprint_id, sp.name as sprint_name,
         t.story_points, t.labels, t.custom, t.rank, t.due_at, t.sla_due_at, t.sla_breached,
         t.resolved_at, t.version, t.created_at, t.updated_at
    from tickets t
    join projects p on p.id = t.project_id
    join statuses s on s.id = t.status_id
    left join users a on a.id = t.assignee_id
    left join users r on r.id = t.reporter_id
    left join sprints sp on sp.id = t.sprint_id`;

const priority = z.enum(['urgent', 'high', 'medium', 'low']);
const type = z.enum(['epic', 'story', 'task', 'bug', 'incident', 'request']);

// Base field definitions carry no defaults so PATCH never resets omitted fields.
const fields = {
  title: z.string().trim().min(1).max(500),
  description: z.string().max(100_000),
  type,
  priority,
  statusId: z.uuid(),
  assigneeId: z.uuid().nullable(),
  parentId: z.uuid().nullable(),
  sprintId: z.uuid().nullable(),
  storyPoints: z.number().min(0).max(1000).nullable(),
  labels: z.array(z.string().trim().toLowerCase().min(1).max(50)).max(30),
  dueAt: z.iso.datetime().nullable(),
  custom: z.record(z.string(), z.unknown()),
};

export const createSchema = z.object({
  ...fields,
  description: fields.description.default(''),
  type: fields.type.default('task'),
  priority: fields.priority.default('medium'),
  statusId: fields.statusId.optional(),
  assigneeId: fields.assigneeId.optional(),
  parentId: fields.parentId.optional(),
  sprintId: fields.sprintId.optional(),
  storyPoints: fields.storyPoints.optional(),
  labels: fields.labels.default([]),
  dueAt: fields.dueAt.optional(),
  custom: fields.custom.default({}),
});

export const patchSchema = z.object(fields).partial().extend({ version: z.number().int().optional() });
export type CreateInput = z.infer<typeof createSchema>;
export type PatchInput = z.infer<typeof patchSchema>;

const COLUMN: Record<string, string> = {
  title: 'title', description: 'description', type: 'type', priority: 'priority', statusId: 'status_id',
  assigneeId: 'assignee_id', parentId: 'parent_id', sprintId: 'sprint_id', storyPoints: 'story_points',
  labels: 'labels', dueAt: 'due_at', custom: 'custom',
};

export interface Actor { id: string | null; source?: 'user' | 'automation' | 'system' }

export async function emit(db: Db, orgId: string, topic: string, payload: Record<string, unknown>) {
  await db.query('insert into outbox (org_id, topic, payload) values ($1, $2, $3)', [orgId, topic, payload]);
}

async function logActivity(db: Db, orgId: string, ticketId: string, actor: Actor, action: string, changes: object = {}) {
  await db.query('insert into activity (org_id, ticket_id, actor_id, action, changes) values ($1,$2,$3,$4,$5)',
    [orgId, ticketId, actor.id, action, changes]);
}

export async function getTicket(db: Db, id: string) {
  return one(db, `${TICKET_SELECT} where t.id = $1 and t.deleted_at is null`, [id]);
}

async function slaDue(db: Db, projectId: string, prio: string, from = new Date()) {
  const pol = await one<{ resolve_minutes: number }>(db,
    'select resolve_minutes from sla_policies where project_id = $1 and priority = $2', [projectId, prio]);
  return pol ? new Date(from.getTime() + pol.resolve_minutes * 60_000).toISOString() : null;
}

async function assertSameProject(db: Db, projectId: string, input: Partial<CreateInput>) {
  if (input.statusId) {
    const s = await one(db, 'select 1 from statuses where id = $1 and project_id = $2', [input.statusId, projectId]);
    if (!s) throw badRequest('statusId does not belong to this project');
  }
  if (input.sprintId) {
    const s = await one(db, "select 1 from sprints where id = $1 and project_id = $2 and state <> 'closed'", [input.sprintId, projectId]);
    if (!s) throw badRequest('sprintId is not an open sprint of this project');
  }
  if (input.parentId) {
    const s = await one(db, 'select 1 from tickets where id = $1 and project_id = $2 and deleted_at is null', [input.parentId, projectId]);
    if (!s) throw badRequest('parentId must be a ticket in this project');
  }
}

async function assertMember(db: Db, orgId: string, userId: string | null | undefined) {
  if (!userId) return;
  const m = await one(db, 'select 1 from memberships where org_id = $1 and user_id = $2', [orgId, userId]);
  if (!m) throw badRequest('Assignee must be a member of the organization');
}

export async function createTicket(c: PoolClient, projectId: string, actor: Actor, input: CreateInput) {
  // Row lock on the project serializes number allocation per project (gap-free keys like ENG-42).
  const proj = await one<{ org_id: string; issue_seq: number }>(c,
    'update projects set issue_seq = issue_seq + 1 where id = $1 and archived_at is null returning org_id, issue_seq', [projectId]);
  if (!proj) throw notFound('Project');
  await assertSameProject(c, projectId, input);
  await assertMember(c, proj.org_id, input.assigneeId);

  const statusId = input.statusId ?? (await one<{ id: string }>(c,
    "select id from statuses where project_id = $1 order by (category <> 'todo'), position limit 1", [projectId]))!.id;
  const { max } = (await one<{ max: number | null }>(c,
    'select max(rank) as max from tickets where project_id = $1 and status_id = $2', [projectId, statusId]))!;
  const rank = (max ?? 0) + 1024;
  const sla = await slaDue(c, projectId, input.priority);

  const row = await one<{ id: string }>(c, `
    insert into tickets (org_id, project_id, number, type, title, description, status_id, priority, assignee_id,
                         reporter_id, parent_id, sprint_id, story_points, labels, custom, rank, due_at, sla_due_at)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) returning id`,
    [proj.org_id, projectId, proj.issue_seq, input.type, input.title, input.description, statusId, input.priority,
     input.assigneeId ?? null, actor.id, input.parentId ?? null, input.sprintId ?? null, input.storyPoints ?? null,
     [...new Set(input.labels)], input.custom, rank, input.dueAt ?? null, sla]);

  const id = row!.id;
  await c.query('insert into watchers (ticket_id, user_id) select $1, u from unnest($2::uuid[]) u where u is not null on conflict do nothing',
    [id, [actor.id, input.assigneeId ?? null]]);
  await logActivity(c, proj.org_id, id, actor, 'created');
  const ticket = await getTicket(c, id);
  await emit(c, proj.org_id, 'ticket.created', { ticket, actor });
  return ticket;
}

export async function updateTicket(c: PoolClient, id: string, actor: Actor, patch: PatchInput) {
  const cur = await one(c, 'select * from tickets where id = $1 and deleted_at is null for update', [id]);
  if (!cur) throw notFound('Ticket');
  if (patch.version !== undefined && patch.version !== cur.version) {
    throw conflict('Ticket was modified by someone else', { currentVersion: cur.version });
  }
  await assertSameProject(c, cur.project_id, patch);
  if (patch.assigneeId !== undefined) await assertMember(c, cur.org_id, patch.assigneeId);
  if (patch.parentId === id) throw badRequest('A ticket cannot be its own parent');

  const sets: string[] = [];
  const vals: unknown[] = [];
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const [k, col] of Object.entries(COLUMN)) {
    const v = (patch as Record<string, unknown>)[k];
    if (v === undefined) continue;
    const next = k === 'labels' ? [...new Set(v as string[])] : v;
    const prev = cur[col];
    const same = JSON.stringify(prev instanceof Date ? prev.toISOString() : prev) === JSON.stringify(next);
    if (same) continue;
    vals.push(next);
    sets.push(`${col} = $${vals.length}`);
    changes[k] = { from: prev, to: next };
  }

  let statusChanged: { from: string; to: string; category: string } | null = null;
  if (changes.statusId) {
    const [from, to] = await Promise.all([
      one(c, 'select name, category from statuses where id = $1', [cur.status_id]),
      one(c, 'select name, category from statuses where id = $1', [patch.statusId]),
    ]);
    statusChanged = { from: from.name, to: to.name, category: to.category };
    if (to.category === 'done' && from.category !== 'done') sets.push('resolved_at = now()');
    if (to.category !== 'done' && from.category === 'done') sets.push('resolved_at = null');
    if (!changes.rank) {
      const { max } = (await one(c, 'select max(rank) as max from tickets where project_id = $1 and status_id = $2', [cur.project_id, patch.statusId]))!;
      vals.push((max ?? 0) + 1024);
      sets.push(`rank = $${vals.length}`);
    }
  }
  if (changes.priority) {
    vals.push(await slaDue(c, cur.project_id, patch.priority!, cur.created_at));
    sets.push(`sla_due_at = $${vals.length}`, 'sla_breached = false');
  }
  if (!sets.length) return getTicket(c, id);

  vals.push(id);
  await c.query(`update tickets set ${sets.join(', ')}, version = version + 1, updated_at = now() where id = $${vals.length}`, vals);
  if (changes.assigneeId?.to) {
    await c.query('insert into watchers values ($1, $2) on conflict do nothing', [id, changes.assigneeId.to]);
  }
  await logActivity(c, cur.org_id, id, actor, statusChanged ? 'transitioned' : 'updated',
    statusChanged ? { ...changes, status: statusChanged } : changes);
  const ticket = await getTicket(c, id);
  await emit(c, cur.org_id, 'ticket.updated', { ticket, changes: Object.keys(changes), actor });
  if (statusChanged) await emit(c, cur.org_id, 'ticket.status_changed', { ticket, status: statusChanged, actor });
  return ticket;
}

/** Drag & drop: place ticket between neighbours using fractional ranking (O(1) writes per move). */
export async function moveTicket(c: PoolClient, id: string, actor: Actor, statusId: string, beforeId?: string, afterId?: string) {
  const cur = await one(c, 'select project_id from tickets where id = $1 and deleted_at is null', [id]);
  if (!cur) throw notFound('Ticket');
  const rankOf = async (tid?: string) =>
    tid ? (await one<{ rank: number }>(c, 'select rank from tickets where id = $1 and project_id = $2', [tid, cur.project_id]))?.rank : undefined;
  const [before, after] = await Promise.all([rankOf(beforeId), rankOf(afterId)]);
  let rank: number;
  if (before !== undefined && after !== undefined) rank = (before + after) / 2;
  else if (after !== undefined) rank = after + 1024;          // dropped below `after`
  else if (before !== undefined) rank = before - 1024;        // dropped above `before`
  else rank = 1024;
  // Rebalance a column when floating precision gets too tight.
  if (before !== undefined && after !== undefined && Math.abs(before - after) < 1e-6) {
    await c.query(`update tickets t set rank = x.rn * 1024 from (
      select id, row_number() over (order by rank) rn from tickets where project_id = $1 and status_id = $2) x
      where t.id = x.id`, [cur.project_id, statusId]);
    return moveTicket(c, id, actor, statusId, beforeId, afterId);
  }
  await c.query('update tickets set rank = $1 where id = $2', [rank, id]);
  return updateTicket(c, id, actor, { statusId });
}

export async function ticketDetail(db: Db, id: string) {
  const ticket = await getTicket(db, id);
  if (!ticket) throw notFound('Ticket');
  const [comments, activity, children, links, watchers] = await Promise.all([
    many(db, `select c.id, c.body, c.created_at, c.edited_at, c.author_id, u.name as author_name
                from comments c left join users u on u.id = c.author_id where c.ticket_id = $1 order by c.created_at`, [id]),
    many(db, `select a.id, a.action, a.changes, a.created_at, coalesce(u.name, 'Automation') as actor_name
                from activity a left join users u on u.id = a.actor_id where a.ticket_id = $1 order by a.id desc limit 100`, [id]),
    many(db, `${TICKET_SELECT} where t.parent_id = $1 and t.deleted_at is null order by t.rank`, [id]),
    many(db, `select l.kind, 'outward' as direction, t.id, p.key || '-' || t.number as key, t.title
                from ticket_links l join tickets t on t.id = l.to_id join projects p on p.id = t.project_id where l.from_id = $1
              union all
              select l.kind, 'inward', t.id, p.key || '-' || t.number, t.title
                from ticket_links l join tickets t on t.id = l.from_id join projects p on p.id = t.project_id where l.to_id = $1`, [id]),
    many(db, 'select u.id, u.name from watchers w join users u on u.id = w.user_id where w.ticket_id = $1', [id]),
  ]);
  return { ...ticket, comments, activity, children, links, watchers };
}
