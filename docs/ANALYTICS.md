> **Team edition.** This document describes the earlier multi-tenant team version of Relay (git tag `team-edition`). The current app is the personal ticket tracker described in the README.

# Analytics & BI (Databricks AI/BI)

Relay ships three stable read models in the `analytics` schema (migration `003_analytics_views.sql`):
`analytics.ticket_facts` (one row per ticket with cycle time, SLA outcome, sprint, assignee), `analytics.daily_flow` (created/resolved per day & project),
`analytics.sprint_summary`. Point BI at these, never at the OLTP tables.

## Getting the data to Databricks
| Option | When |
|---|---|
| **Lakehouse Federation** (Unity Catalog foreign catalog → Postgres replica) | Fastest start, queries run live against a replica. |
| **Lakeflow Connect / CDC** into Delta tables | Larger volume, history, joins with other company data. |

Use a **read replica** and a read-only role limited to `analytics.*`.

## Dashboard spec (build with the `databricks-aibi-dashboards` skill once a workspace is connected)
Datasets (SQL on the views): `flow` (daily_flow, last 90 d), `open_by_priority`, `cycle_time` (percentile_cont over `cycle_hours` by week/project),
`sla` (avg of `sla_met` by project/priority), `workload` (open tickets & points by assignee), `sprint` (sprint_summary).

Pages & widgets: **Overview** — KPI counters (open, created/resolved 30 d, SLA met %, p50/p90 cycle), line: created vs resolved, bar: open by priority;
**Throughput** — weekly resolved by project, cycle-time p50/p90 trend; **Team** — workload table, overdue by assignee; **Sprints** — committed vs completed points.
Global filters: date range, project, assignee, type.

> **Status:** not executed. The Databricks CLI isn't installed in the authoring sandbox and no workspace/credentials were available, so no dashboard was created.
> To finish: `databricks auth login`, create the federation/connection, then run `/databricks:databricks-aibi-dashboards` with the datasets above.
