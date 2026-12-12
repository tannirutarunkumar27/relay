import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireAuth, requireOrgRole } from '../auth.js';
import { many, one, readPool } from '../db.js';
import { cached } from '../redis.js';
import { parse } from '../validate.js';

export default async function insightRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  /** Analytics run on the read replica and are cached for 30s (invalidated by the worker on writes). */
  app.get('/orgs/:id/dashboard', async (req) => {
    const { id: orgId } = parse(z.object({ id: z.uuid() }), req.params);
    await requireOrgRole(req, orgId);
    const { projectId, days } = parse(z.object({
      projectId: z.uuid().optional(), days: z.coerce.number().int().min(7).max(180).default(30),
    }), req.query);
    return cached(`dash:${orgId}:${projectId ?? 'all'}:${days}`, 30, async () => {
      const scope = 't.org_id = $1 and t.deleted_at is null and ($2::uuid is null or t.project_id = $2)';
      const args = [orgId, projectId ?? null];
      const [totals, trend, byStatus, byPriority, byType, workload, cycle, sprint, recent] = await Promise.all([
        one(readPool, `select
            count(*) filter (where s.category <> 'done')::int as open,
            count(*) filter (where s.category = 'in_progress')::int as in_progress,
            count(*) filter (where t.created_at > now() - make_interval(days => $3))::int as created,
            count(*) filter (where t.resolved_at > now() - make_interval(days => $3))::int as resolved,
            count(*) filter (where t.sla_breached and s.category <> 'done')::int as breached,
            count(*) filter (where t.due_at < now() and s.category <> 'done')::int as overdue,
            count(*) filter (where t.assignee_id is null and s.category <> 'done')::int as unassigned
          from tickets t join statuses s on s.id = t.status_id where ${scope}`, [...args, days]),
        many(readPool, `select d::date as day,
            (select count(*) from tickets t where ${scope} and t.created_at::date = d::date)::int as created,
            (select count(*) from tickets t where ${scope} and t.resolved_at::date = d::date)::int as resolved
          from generate_series(current_date - ($3::int - 1), current_date, interval '1 day') d order by d`, [...args, days]),
        many(readPool, `select s.name, s.category, count(*)::int as count from tickets t join statuses s on s.id = t.status_id
          where ${scope} group by s.name, s.category order by s.category, min(s.position)`, args),
        many(readPool, `select t.priority, count(*)::int as count from tickets t join statuses s on s.id = t.status_id
          where ${scope} and s.category <> 'done' group by t.priority
          order by array_position(array['urgent','high','medium','low']::ticket_priority[], t.priority)`, args),
        many(readPool, `select t.type, count(*)::int as count from tickets t where ${scope} group by t.type order by count desc`, args),
        many(readPool, `select coalesce(u.name, 'Unassigned') as name, count(*)::int as open,
            coalesce(sum(t.story_points), 0)::float as points,
            count(*) filter (where t.priority in ('urgent','high'))::int as hot
          from tickets t join statuses s on s.id = t.status_id left join users u on u.id = t.assignee_id
          where ${scope} and s.category <> 'done' group by u.name order by open desc limit 12`, args),
        one(readPool, `select
            round(extract(epoch from percentile_cont(0.5) within group (order by t.resolved_at - t.created_at)) / 3600)::int as p50_hours,
            round(extract(epoch from percentile_cont(0.9) within group (order by t.resolved_at - t.created_at)) / 3600)::int as p90_hours,
            round(100.0 * count(*) filter (where not t.sla_breached) / nullif(count(*), 0))::int as sla_met_pct
          from tickets t where ${scope} and t.resolved_at > now() - make_interval(days => $3)`, [...args, days]),
        projectId ? one(readPool, `select sp.id, sp.name, sp.ends_at,
            coalesce(sum(t.story_points), 0)::float as total_points,
            coalesce(sum(t.story_points) filter (where s.category = 'done'), 0)::float as done_points,
            count(t.id)::int as total, count(t.id) filter (where s.category = 'done')::int as done
          from sprints sp left join tickets t on t.sprint_id = sp.id and t.deleted_at is null
          left join statuses s on s.id = t.status_id
          where sp.project_id = $1 and sp.state = 'active' group by sp.id`, [projectId]) : null,
        many(readPool, `select a.action, a.created_at, coalesce(u.name, 'Automation') as actor, p.key || '-' || t.number as key, t.title, t.id as ticket_id
          from activity a join tickets t on t.id = a.ticket_id join projects p on p.id = t.project_id
          left join users u on u.id = a.actor_id where ${scope} order by a.id desc limit 15`, args),
      ]);
      return { totals, trend, byStatus, byPriority, byType, workload, cycle, sprint, recent, generatedAt: new Date() };
    });
  });

  app.get('/notifications', async (req) => {
    const items = await many(app.db, `select n.*, p.key || '-' || t.number as ticket_key from notifications n
      left join tickets t on t.id = n.ticket_id left join projects p on p.id = t.project_id
      where n.user_id = $1 order by n.created_at desc limit 50`, [req.user.id]);
    const { unread } = (await one(app.db, 'select count(*)::int as unread from notifications where user_id = $1 and read_at is null', [req.user.id]))!;
    return { items, unread };
  });

  app.post('/notifications/read', async (req) => {
    const { ids } = parse(z.object({ ids: z.array(z.uuid()).optional() }), req.body ?? {});
    await app.db.query(`update notifications set read_at = now() where user_id = $1 and read_at is null
      and ($2::uuid[] is null or id = any($2))`, [req.user.id, ids ?? null]);
    return { ok: true };
  });
}
