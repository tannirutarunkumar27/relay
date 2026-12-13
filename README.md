# Relay

A fast, keyboard-first ticketing & project-management platform: boards, backlogs & sprints, service-desk SLAs, a JQL-style query language (**RQL**), no-code automations, webhooks, realtime updates and dashboards — built to scale horizontally.

## Live demo

**https://relay-tickets.vercel.app** — log in with `demo@relay.dev` / `password123` (seeded demo workspace: boards, sprints, SLAs, automations, dashboards).

How this demo is deployed (Vercel + Supabase Postgres, free tiers):
- `deploy/` holds three small files. Vercel's build clones this repo, builds the SPA and bundles the API into a single serverless function (Build Output API), so no source upload or Git integration is needed.
- The function migrates the database on boot and seeds the demo org (`SEED_DEMO=true`). Redis is disabled (`REDIS_URL=none`, in-memory fallback).
- Serverless has no always-on worker: the outbox is drained right after each write (`waitUntil`), and the UI polls every ~20 s instead of using WebSockets.
- It's a public demo with a known login and disposable data. For production use the Docker/Kubernetes setup below, which runs the real worker, Redis and WebSockets.

**Stack:** React 19 + Vite · Fastify (Node 22, TypeScript) · PostgreSQL 16 · Redis 7 · Docker / Kubernetes.
Design docs: [`docs/SYSTEM_DESIGN.md`](docs/SYSTEM_DESIGN.md) · [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md) · [`docs/ANALYTICS.md`](docs/ANALYTICS.md)

## Quick start
**Docker (full stack, 2 API replicas + worker):**
```bash
docker compose up --build
docker compose --profile seed run --rm seed     # optional demo data
# open http://localhost:8080  ·  demo@relay.dev / password123
```
**Local dev** (needs Postgres 16 + Redis):
```bash
npm install
export DATABASE_URL=postgres://postgres@localhost:5432/relay REDIS_URL=redis://localhost:6379
npm run migrate && npm run seed
npm run dev          # api :4000, worker, web :5173
npm test             # RQL unit tests + API integration tests (real DB)
npm run -w apps/api bench   # query/throughput benchmark (needs a loaded relay_bench DB)
```

## Features
| Area | What's there |
|---|---|
| Projects | Software / service-desk / business templates, per-project workflows, WIP limits, SLA policies |
| Work | Epics → stories/tasks/bugs/incidents/requests, sub-issues, links (blocks/relates/duplicates), labels, points, due dates, watchers |
| Boards | Drag & drop (optimistic, fractional ranking), sprint & RQL filters, quick-add |
| Planning | Backlog, sprints (start/complete with carry-over), bulk edit |
| Search | **RQL** + full-text, saved presets, ⌘K palette |
| Automation | Rule engine: triggers × RQL conditions × actions (assign, label, priority, transition, comment, notify); loop-safe |
| SLA | Per-priority targets, breach scanner, breach badges and alerts |
| Collaboration | Comments, @mentions, notifications (in-app), realtime updates |
| Integrations | HMAC-signed outbound webhooks |
| Insight | KPIs, created-vs-resolved, cycle time p50/p90, SLA %, workload, sprint progress |
| Platform | RBAC, audit trail, optimistic concurrency, idempotent creates, rate limiting, health/metrics |

### RQL cheat-sheet
```
status:"In Review",done   priority:urgent,high   -type:epic   assignee:me|none|email   label:api   project:ENG   key:ENG-12
sprint:active|backlog|"Sprint 14"   is:open|resolved|breached|overdue|unassigned   created>7d   updated<2026-01-01   points>=3
order:-priority|created|due|sla|points      "free text" searches title/description
```

## API (v1, JSON, Bearer auth)
`POST /auth/register|login` · `GET /me` · `GET|POST /orgs/:id/projects|members|webhooks` · `GET /orgs/:id/tickets?q=&cursor=` · `GET /orgs/:id/dashboard`
`GET /projects/:id[/board]` · `POST /projects/:id/tickets|sprints|statuses|automations` · `GET|PATCH|DELETE /tickets/:id` · `POST /tickets/:id/move|comments|links|watch` · `POST /tickets/bulk`
`POST /sprints/:id/start|complete` · `GET /notifications` · `WS /ws?token=` · `GET /healthz /readyz /metrics`
Errors: `{ "error": "code", "message": "…", "details": … }` — `409` on stale `version`, `400` validation, `403` tenant/role.

## Repo layout
```
apps/api   Fastify API, worker, RQL compiler, migrations (SQL), tests, benchmark
apps/web   React SPA (design tokens → components → pages)
infra      nginx.conf, Kubernetes manifests
docs       system design, design system, analytics
```
