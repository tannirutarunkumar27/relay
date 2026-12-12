-- Stable, BI-friendly read models. Point Databricks (Lakehouse Federation / Lakeflow Connect),
-- Metabase, Superset or Looker at these instead of the OLTP tables so the app schema can evolve freely.
create schema if not exists analytics;

create or replace view analytics.ticket_facts as
select t.id            as ticket_id,
       o.id            as org_id,
       p.id            as project_id,
       p.key           as project_key,
       p.kind          as project_kind,
       p.key || '-' || t.number as ticket_key,
       t.type, t.priority,
       s.name          as status,
       s.category      as status_category,
       t.assignee_id, a.name as assignee_name,
       sp.name         as sprint,
       t.story_points,
       t.created_at, t.resolved_at,
       t.sla_due_at, t.sla_breached,
       (t.resolved_at is not null)                                            as is_resolved,
       extract(epoch from (t.resolved_at - t.created_at)) / 3600.0           as cycle_hours,
       case when t.resolved_at is not null
            then not (t.sla_due_at is not null and t.resolved_at > t.sla_due_at) end as sla_met,
       (t.due_at < now() and t.resolved_at is null)                           as is_overdue
  from tickets t
  join organizations o on o.id = t.org_id
  join projects p      on p.id = t.project_id
  join statuses s      on s.id = t.status_id
  left join users a    on a.id = t.assignee_id
  left join sprints sp on sp.id = t.sprint_id
 where t.deleted_at is null;

-- Daily created/resolved flow per project (the classic cumulative-flow / throughput input).
create or replace view analytics.daily_flow as
with days as (
  select org_id, project_id, created_at::date as day, count(*) as created, 0 as resolved from analytics.ticket_facts group by 1, 2, 3
  union all
  select org_id, project_id, resolved_at::date, 0, count(*) from analytics.ticket_facts where resolved_at is not null group by 1, 2, 3
)
select org_id, project_id, day, sum(created)::int as created, sum(resolved)::int as resolved
  from days group by org_id, project_id, day;

create or replace view analytics.sprint_summary as
select project_id, sprint, count(*) as tickets,
       coalesce(sum(story_points), 0)                                           as committed_points,
       coalesce(sum(story_points) filter (where status_category = 'done'), 0)   as completed_points
  from analytics.ticket_facts where sprint is not null group by project_id, sprint;
