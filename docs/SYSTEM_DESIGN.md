> **Team edition.** This document describes the earlier multi-tenant team version of Relay (git tag `team-edition`). The current app is the personal ticket tracker described in the README.

# Relay — System Design

## 1. Requirements
**Functional:** orgs/RBAC, projects with configurable workflows, tickets (epic/story/task/bug/incident/request), boards, backlog & sprints,
search (RQL), comments/@mentions, links, SLAs, automations, webhooks, notifications, dashboards, audit trail, realtime updates.

**Non-functional (targets):** p95 read < 150 ms, p95 write < 300 ms · 99.9% availability · no lost writes · zero-downtime deploys ·
horizontal scalability of every tier · tenant isolation · full auditability.

**Capacity model (design point: 10k orgs, 1M users, 200M tickets):** ~50 ticket writes/s average, ~500/s peak (≈10× read:write on boards,
searches, drawers → ~5k reads/s peak). One ticket row ≈ 1 KB + ≈ 0.9 KB of indexes (measured: 325 MB for 300k tickets) → 200M tickets ≈ 400 GB. Fits one large
Postgres primary for a long time; the scale-out path below handles what comes after.

## 2. Architecture
```
 Browser (React SPA) ──HTTPS──► CDN/Ingress ─► nginx (static + /api proxy, WS upgrade)
        ▲  WebSocket                                │
        │                                    ┌──────▼───────┐   N stateless replicas, HPA on CPU
        │                                    │  API (Fastify)│── Redis: rate-limit, cache, idempotency, pub/sub
        │                                    └──────┬───────┘
        │   realtime fan-out                        │ writes (1 txn: state + audit + outbox)
        │   Redis pub/sub ◄──────────────┐   ┌──────▼──────────────┐      reads ┌──────────────┐
        └─────────────────────────────── │ ──│ Postgres primary    │──repl.────►│ read replica │ (search, board, dashboard)
                                         │   └──────▲──────────────┘            └──────────────┘
                                   ┌─────┴─────┐    │ FOR UPDATE SKIP LOCKED + LISTEN/NOTIFY
                                   │  Workers  │────┘  outbox relay → notifications · automations · webhooks · SLA scanner
                                   └───────────┘
```
Three deployables from two images: **web** (nginx+SPA), **api** (`dist/index.js`), **worker** (`dist/worker.js`). All stateless; state lives in Postgres (source of truth) and Redis (disposable).

## 3. Key design decisions
| Concern | Decision | Why / trade-off |
|---|---|---|
| Primary store | PostgreSQL | Strong consistency, transactions, FTS, JSONB, partial/GIN indexes; avoids a second search system until needed. |
| Multi-tenancy | Shared schema, `org_id` on every row, membership check on every request | Cheap, simple, scales to many small tenants. Path to isolation: Postgres RLS (policy per `org_id`) and per-tenant shards for whales. |
| Ticket keys (`ENG-42`) | Per-project counter incremented with `UPDATE … RETURNING` in the create txn | Gap-free, race-free; serializes creates per project only (measured ≈3.6k creates/s on a laptop-class VM). |
| Concurrent edits | Optimistic concurrency: `version` column, `If-Match`/`version` → **409**, UI offers *Load latest / Overwrite* | No lost updates without pessimistic locks; board stays fast. |
| Drag & drop ordering | Fractional `rank` (midpoint between neighbours), auto-rebalance when gap < 1e-6 | O(1) row writes per move instead of renumbering a column. |
| Events | **Transactional outbox**: event row written in the same txn as the change; worker relays it | No dual-write problem — a crash can't lose or phantom an event. At-least-once delivery. |
| Worker scaling | `FOR UPDATE SKIP LOCKED` batches, per-event savepoints, max 10 attempts (poison-event parking) | N workers safely; one bad event can't block the queue. `LISTEN/NOTIFY` wakes workers in ~ms; 2 s poll is the fallback. |
| Realtime | Worker commits → publishes on Redis → each API replica forwards to its sockets | No sticky sessions; WS tier scales with API replicas. Clients reconnect with jittered exponential backoff and refetch. |
| Retries | `Idempotency-Key` on create endpoints (Redis, 24 h) + client retries only for GET/idempotent | Safe retries across flaky networks/deploys. |
| Search | RQL → parameterized SQL; Postgres FTS (`tsvector` GIN, weighted title/description) + trigram | One system, no sync lag. Offload to OpenSearch via CDC when per-tenant volumes demand (§5). |
| Pagination | Keyset `(created_at,id)` for the default order; offset only for explicit `order:` | Stable and O(log n) deep into 100M rows. |
| Automations | Async in the worker, RQL conditions, actions run as `source: automation`; events from automations don't re-trigger rules | Prevents infinite loops; keeps the request path fast. |
| SLA | `sla_due_at` computed at create/priority change; scanner flags breaches under a Postgres advisory lock (one leader) | Partial index on unresolved tickets makes the scan cheap. |
| Soft delete + audit | `deleted_at` on tickets; append-only `activity` with field-level diffs | Recoverability and compliance. |

## 4. Measured performance (this repo, `npm run bench`, 300k tickets, single Postgres on a small VM, warm cache)
| Operation | p50 | p95 |
|---|---|---|
| Org ticket list, newest 50 (keyset) | 3.2 ms | 3.5 ms |
| Keyset page 2 | 2.4 ms | 2.8 ms |
| `priority:urgent is:open label:api` | 2.6 ms | 2.8 ms |
| Full-text `login timeout` | 4.7 ms | 4.8 ms |
| `assignee:me type:bug created>7d` | 0.7 ms | 0.8 ms |
| `key:P1-12345` | 1.0 ms | 1.1 ms |
| Board, 2000 cards for one project | 44.6 ms | 47.6 ms |
| Org-wide dashboard aggregate over 300k rows | 41.6 ms | 47.1 ms |
| Ticket creates (txn incl. counter lock), 8 projects in parallel | ≈3.6k/s | |

These are DB-only timings (not HTTP end-to-end) on a tiny machine; treat them as order-of-magnitude evidence that the indexing strategy works,
not as a capacity guarantee. The dashboard aggregate is the one that grows linearly with org size — hence the 30 s Redis cache and the replica; at larger scale
move it to the pre-aggregated `analytics.*` views or a rollup table.

## 5. Scaling path (in the order you'd need it)
1. **Stateless tiers**: add API/worker replicas (HPA in `infra/k8s/relay.yaml`). Rate limits, cache and pub/sub are already shared via Redis.
2. **PgBouncer** (transaction pooling) in front of Postgres once replicas × `DB_POOL_MAX` approaches `max_connections`.
3. **Read replica**: set `DATABASE_REPLICA_URL`; search, board, detail and dashboard already route through `readPool`. Accept replica lag for these views (writes return the fresh row).
4. **Partition** `activity` and `outbox` by time (drop/archive old partitions); `tickets` by hash(`org_id`) when a single table passes ~500M rows. All hot indexes already lead with a tenant or project key.
5. **Search offload**: stream `tickets` changes (Debezium/CDC or the outbox itself) to OpenSearch; RQL's compile step swaps its backend.
6. **Shard by org**: a directory service maps `org_id → cluster`; the API resolves the pool per request. Large tenants get their own cluster.
7. **Analytics**: replicate `analytics.*` to a lakehouse (see ANALYTICS.md) so BI load never touches OLTP.

## 6. Reliability
- **Failure isolation:** Redis down → cache misses, rate limiter fails open (`skipOnError`), idempotency degrades to best-effort, `/readyz` reports `degraded` but stays ready; Postgres down → `/readyz` 503 pulls pods from the LB. Realtime loss only delays UI refresh (clients refetch on reconnect).
- **Durability:** outbox + at-least-once delivery; handlers are idempotent in effect (notifications may rarely duplicate — acceptable trade-off, dedupe key is a possible hardening).
- **Deploys:** rolling update with `maxUnavailable: 0`, readiness gating, `preStop` drain, graceful shutdown (stop accepting → drain → close pools, 15 s cap), PDB `minAvailable: 2`.
- **Migrations:** ordered SQL files, each transactional, guarded by an advisory lock so concurrent boots are safe. Rule of thumb: expand → deploy → contract.
- **Backups/DR (to configure in prod):** managed Postgres with PITR + cross-region replica; RPO ≤ 5 min, RTO ≤ 30 min target.
- **SLOs:** availability 99.9% (readyz-based), p95 API latency < 300 ms, outbox lag < 5 s. Metrics: `/metrics` (Prometheus) — request histogram by route/status plus Node defaults. Alert on error-rate, p95, outbox pending count and oldest-pending age.

## 7. Security
JWT (HS256, 12 h) + bcrypt(11); strict rate limit on auth routes, global per-user/IP limit shared across replicas; helmet headers; zod validation on every input;
all SQL parameterized (RQL compiles to placeholders — covered by a unit test with an injection string); role checks per route (viewer < member < admin < owner);
cross-tenant access returns 403 (integration-tested); assignees must be org members; webhook payloads HMAC-signed (`X-Relay-Signature`), https-only targets; secrets via env/Secret.
**Known gaps / next steps:** refresh tokens + token revocation, SSO/SAML + SCIM, Postgres RLS as defense in depth, webhook SSRF allow-listing (block private IP ranges), attachment storage with AV scanning, per-tenant encryption keys, audit-log export.

## 8. Not built yet (honest scope)
File attachments, rich-text/markdown rendering and mention autocomplete in the UI, email delivery of notifications, custom fields UI (stored in `tickets.custom`), roadmap/timeline view, workflow transition rules, OIDC/SAML,
i18n. Containers/K8s manifests are provided and reviewed but **images were not built in the authoring sandbox** (no Docker daemon); CI builds them.
