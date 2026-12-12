import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireOrgRole, requireProjectRole } from '../auth.js';
import { many, one, tx } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { parse } from '../validate.js';

const WORKFLOWS: Record<string, [string, 'todo' | 'in_progress' | 'done'][]> = {
  software: [['Backlog', 'todo'], ['To Do', 'todo'], ['In Progress', 'in_progress'], ['In Review', 'in_progress'], ['Done', 'done']],
  service_desk: [['Open', 'todo'], ['In Progress', 'in_progress'], ['Waiting for Customer', 'in_progress'], ['Resolved', 'done']],
  business: [['To Do', 'todo'], ['Doing', 'in_progress'], ['Done', 'done']],
};
const DEFAULT_SLA = { urgent: 4 * 60, high: 24 * 60, medium: 72 * 60, low: 7 * 24 * 60 };

const id = z.object({ id: z.uuid() });

export default async function orgRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  // ---------- Organizations & members ----------
  app.post('/orgs', async (req, reply) => {
    const { name } = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    const org = await tx(async (c) => {
      const o = (await one(c, `insert into organizations (name, slug)
        values ($1, regexp_replace(lower($1), '[^a-z0-9]+', '-', 'g') || '-' || substr(md5(random()::text),1,6)) returning *`, [name]))!;
      await c.query("insert into memberships values ($1, $2, 'owner')", [o.id, req.user.id]);
      return o;
    });
    reply.code(201);
    return { ...org, role: 'owner' };
  });

  app.get('/orgs/:id/members', async (req) => {
    const { id: orgId } = parse(id, req.params);
    await requireOrgRole(req, orgId);
    return many(app.db, `select u.id, u.name, u.email, m.role from memberships m join users u on u.id = m.user_id
      where m.org_id = $1 order by u.name`, [orgId]);
  });

  app.post('/orgs/:id/members', async (req, reply) => {
    const { id: orgId } = parse(id, req.params);
    await requireOrgRole(req, orgId, 'admin');
    const body = parse(z.object({ email: z.email(), role: z.enum(['admin', 'member', 'viewer']).default('member') }), req.body);
    const u = await one(app.db, 'select id, name, email from users where email = $1', [body.email]);
    if (!u) throw notFound('User (they must sign up first)');
    const r = await app.db.query('insert into memberships (org_id, user_id, role) values ($1,$2,$3) on conflict do nothing', [orgId, u.id, body.role]);
    if (!r.rowCount) throw conflict('User is already a member');
    reply.code(201);
    return { ...u, role: body.role };
  });

  // ---------- Projects ----------
  app.get('/orgs/:id/projects', async (req) => {
    const { id: orgId } = parse(id, req.params);
    await requireOrgRole(req, orgId);
    return many(app.db, `select p.*, (select count(*) from tickets t join statuses s on s.id = t.status_id
        where t.project_id = p.id and t.deleted_at is null and s.category <> 'done')::int as open_count
      from projects p where p.org_id = $1 and p.archived_at is null order by p.name`, [orgId]);
  });

  app.post('/orgs/:id/projects', async (req, reply) => {
    const { id: orgId } = parse(id, req.params);
    await requireOrgRole(req, orgId, 'admin');
    const body = parse(z.object({
      key: z.string().trim().toUpperCase().regex(/^[A-Z][A-Z0-9]{1,9}$/, '2-10 chars, letters/digits, starts with a letter'),
      name: z.string().trim().min(1).max(100),
      description: z.string().max(5000).default(''),
      kind: z.enum(['software', 'service_desk', 'business']).default('software'),
    }), req.body);
    const project = await tx(async (c) => {
      if (await one(c, 'select 1 from projects where org_id = $1 and key = $2', [orgId, body.key])) throw conflict(`Key ${body.key} is taken`);
      const p = (await one(c, `insert into projects (org_id, key, name, description, kind, lead_id)
        values ($1,$2,$3,$4,$5,$6) returning *`, [orgId, body.key, body.name, body.description, body.kind, req.user.id]))!;
      const wf = WORKFLOWS[body.kind];
      await c.query(`insert into statuses (project_id, name, category, position)
        select $1, x.name, x.cat::status_category, x.pos from unnest($2::text[], $3::text[], $4::int[]) as x(name, cat, pos)`,
        [p.id, wf.map((w) => w[0]), wf.map((w) => w[1]), wf.map((_, i) => i)]);
      await c.query(`insert into sla_policies select $1, k::ticket_priority, v from unnest($2::text[], $3::int[]) as x(k, v)`,
        [p.id, Object.keys(DEFAULT_SLA), Object.values(DEFAULT_SLA)]);
      return p;
    });
    reply.code(201);
    return project;
  });

  app.get('/projects/:id', async (req) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId);
    const project = await one(app.db, 'select * from projects where id = $1', [projectId]);
    const [statuses, sprints, sla, members] = await Promise.all([
      many(app.db, 'select * from statuses where project_id = $1 order by position', [projectId]),
      many(app.db, "select * from sprints where project_id = $1 and state <> 'closed' order by created_at", [projectId]),
      many(app.db, 'select priority, resolve_minutes from sla_policies where project_id = $1', [projectId]),
      many(app.db, `select u.id, u.name, u.email, m.role from memberships m join users u on u.id = m.user_id where m.org_id = $1 order by u.name`, [project.org_id]),
    ]);
    return { ...project, statuses, sprints, sla, members };
  });

  app.patch('/projects/:id', async (req) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId, 'admin');
    const body = parse(z.object({
      name: z.string().trim().min(1).max(100).optional(),
      description: z.string().max(5000).optional(),
      archived: z.boolean().optional(),
    }), req.body);
    return one(app.db, `update projects set name = coalesce($2, name), description = coalesce($3, description),
      archived_at = case when $4::boolean is null then archived_at when $4 then now() else null end
      where id = $1 returning *`, [projectId, body.name ?? null, body.description ?? null, body.archived ?? null]);
  });

  app.post('/projects/:id/statuses', async (req, reply) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId, 'admin');
    const body = parse(z.object({
      name: z.string().trim().min(1).max(50),
      category: z.enum(['todo', 'in_progress', 'done']),
      wipLimit: z.number().int().positive().nullable().optional(),
    }), req.body);
    reply.code(201);
    return one(app.db, `insert into statuses (project_id, name, category, position, wip_limit)
      values ($1, $2, $3, (select coalesce(max(position), -1) + 1 from statuses where project_id = $1), $4) returning *`,
      [projectId, body.name, body.category, body.wipLimit ?? null]);
  });

  app.put('/projects/:id/sla', async (req) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId, 'admin');
    const body = parse(z.record(z.enum(['urgent', 'high', 'medium', 'low']), z.number().int().positive()), req.body);
    await tx(async (c) => {
      for (const [prio, mins] of Object.entries(body)) {
        await c.query(`insert into sla_policies values ($1, $2, $3)
          on conflict (project_id, priority) do update set resolve_minutes = excluded.resolve_minutes`, [projectId, prio, mins]);
      }
    });
    return many(app.db, 'select priority, resolve_minutes from sla_policies where project_id = $1', [projectId]);
  });

  // ---------- Sprints ----------
  app.post('/projects/:id/sprints', async (req, reply) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId, 'member');
    const body = parse(z.object({ name: z.string().trim().min(1).max(100), goal: z.string().max(1000).default('') }), req.body);
    reply.code(201);
    return one(app.db, 'insert into sprints (project_id, name, goal) values ($1,$2,$3) returning *', [projectId, body.name, body.goal]);
  });

  app.post('/sprints/:id/start', async (req) => {
    const { id: sprintId } = parse(id, req.params);
    const s = await one(app.db, 'select * from sprints where id = $1', [sprintId]);
    if (!s) throw notFound('Sprint');
    await requireProjectRole(req, s.project_id, 'member');
    if (s.state !== 'planned') throw badRequest('Only planned sprints can be started');
    const { days } = parse(z.object({ days: z.number().int().min(1).max(60).default(14) }), req.body ?? {});
    try {
      return await one(app.db, `update sprints set state = 'active', starts_at = now(), ends_at = now() + make_interval(days => $2)
        where id = $1 returning *`, [sprintId, days]);
    } catch (e: any) {
      if (e.code === '23505') throw conflict('Another sprint is already active');
      throw e;
    }
  });

  app.post('/sprints/:id/complete', async (req) => {
    const { id: sprintId } = parse(id, req.params);
    const s = await one(app.db, 'select * from sprints where id = $1', [sprintId]);
    if (!s) throw notFound('Sprint');
    await requireProjectRole(req, s.project_id, 'member');
    if (s.state !== 'active') throw badRequest('Only active sprints can be completed');
    const { moveTo } = parse(z.object({ moveTo: z.uuid().nullable().default(null) }), req.body ?? {});
    return tx(async (c) => {
      // Unfinished work rolls over to the chosen sprint or back to the backlog.
      const moved = await c.query(`update tickets t set sprint_id = $2, updated_at = now(), version = version + 1
        from statuses st where st.id = t.status_id and t.sprint_id = $1 and st.category <> 'done'`, [sprintId, moveTo]);
      const sprint = await one(c, "update sprints set state = 'closed', ends_at = now() where id = $1 returning *", [sprintId]);
      return { sprint, carriedOver: moved.rowCount };
    });
  });

  // ---------- Automations ----------
  const actionSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('assign'), userId: z.uuid().nullable() }),
    z.object({ type: z.literal('set_priority'), value: z.enum(['urgent', 'high', 'medium', 'low']) }),
    z.object({ type: z.literal('add_label'), value: z.string().trim().toLowerCase().min(1).max(50) }),
    z.object({ type: z.literal('transition'), status: z.string().min(1) }),
    z.object({ type: z.literal('comment'), body: z.string().min(1).max(5000) }),
    z.object({ type: z.literal('notify'), userId: z.uuid(), message: z.string().max(500).optional() }),
  ]);
  const ruleSchema = z.object({
    name: z.string().trim().min(1).max(100),
    trigger: z.enum(['ticket.created', 'ticket.updated', 'ticket.status_changed']),
    conditions: z.object({ rql: z.string().max(1000).default(''), toStatus: z.string().optional() }).default({ rql: '' }),
    actions: z.array(actionSchema).min(1).max(10),
    enabled: z.boolean().default(true),
  });

  app.get('/projects/:id/automations', async (req) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId);
    return many(app.db, 'select * from automation_rules where project_id = $1 order by created_at', [projectId]);
  });

  app.post('/projects/:id/automations', async (req, reply) => {
    const { id: projectId } = parse(id, req.params);
    await requireProjectRole(req, projectId, 'admin');
    const r = parse(ruleSchema, req.body);
    reply.code(201);
    return one(app.db, `insert into automation_rules (project_id, name, trigger, conditions, actions, enabled, created_by)
      values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [projectId, r.name, r.trigger, r.conditions, JSON.stringify(r.actions), r.enabled, req.user.id]);
  });

  app.patch('/automations/:id', async (req) => {
    const { id: ruleId } = parse(id, req.params);
    const rule = await one(app.db, 'select project_id from automation_rules where id = $1', [ruleId]);
    if (!rule) throw notFound('Automation');
    await requireProjectRole(req, rule.project_id, 'admin');
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    return one(app.db, 'update automation_rules set enabled = $2 where id = $1 returning *', [ruleId, enabled]);
  });

  app.delete('/automations/:id', async (req, reply) => {
    const { id: ruleId } = parse(id, req.params);
    const rule = await one(app.db, 'select project_id from automation_rules where id = $1', [ruleId]);
    if (!rule) throw notFound('Automation');
    await requireProjectRole(req, rule.project_id, 'admin');
    await app.db.query('delete from automation_rules where id = $1', [ruleId]);
    reply.code(204);
  });

  // ---------- Webhooks (outbound integrations) ----------
  app.post('/orgs/:id/webhooks', async (req, reply) => {
    const { id: orgId } = parse(id, req.params);
    await requireOrgRole(req, orgId, 'admin');
    const body = parse(z.object({ url: z.url().refine((u) => u.startsWith('https://'), 'https only'), events: z.array(z.string()).min(1) }), req.body);
    reply.code(201);
    return one(app.db, `insert into webhooks (org_id, url, secret, events) values ($1,$2, encode(gen_random_bytes(24),'hex'), $3)
      returning id, url, events, secret, created_at`, [orgId, body.url, body.events]);
  });
}
