-- Relay core schema. Every tenant-owned row carries org_id so queries are always tenant-scoped
-- and the largest tables can later be hash-partitioned / sharded by org_id (see docs/SYSTEM_DESIGN.md).
create extension if not exists pgcrypto;
create extension if not exists citext;
create extension if not exists pg_trgm;

create type member_role     as enum ('owner', 'admin', 'member', 'viewer');
create type status_category as enum ('todo', 'in_progress', 'done');
create type ticket_type     as enum ('epic', 'story', 'task', 'bug', 'incident', 'request');
create type ticket_priority as enum ('urgent', 'high', 'medium', 'low');
create type sprint_state    as enum ('planned', 'active', 'closed');
create type link_kind       as enum ('blocks', 'relates', 'duplicates');

create table organizations (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  slug       citext not null unique,
  created_at timestamptz not null default now()
);

create table users (
  id            uuid primary key default gen_random_uuid(),
  email         citext not null unique,
  name          text not null,
  password_hash text not null,
  created_at    timestamptz not null default now()
);

create table memberships (
  org_id     uuid not null references organizations on delete cascade,
  user_id    uuid not null references users on delete cascade,
  role       member_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
create index memberships_user on memberships (user_id);

create table projects (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid not null references organizations on delete cascade,
  key         text not null check (key ~ '^[A-Z][A-Z0-9]{1,9}$'),
  name        text not null,
  description text not null default '',
  kind        text not null default 'software' check (kind in ('software', 'service_desk', 'business')),
  lead_id     uuid references users on delete set null,
  issue_seq   int not null default 0,
  created_at  timestamptz not null default now(),
  archived_at timestamptz,
  unique (org_id, key)
);

-- Per-project configurable workflow.
create table statuses (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  name       text not null,
  category   status_category not null,
  position   int not null,
  wip_limit  int check (wip_limit > 0),
  unique (project_id, name)
);

create table sprints (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  name       text not null,
  goal       text not null default '',
  state      sprint_state not null default 'planned',
  starts_at  timestamptz,
  ends_at    timestamptz,
  created_at timestamptz not null default now()
);
create unique index sprints_one_active on sprints (project_id) where state = 'active';

create table sla_policies (
  project_id      uuid not null references projects on delete cascade,
  priority        ticket_priority not null,
  resolve_minutes int not null check (resolve_minutes > 0),
  primary key (project_id, priority)
);

create table tickets (
  id           uuid primary key default gen_random_uuid(),
  org_id       uuid not null references organizations on delete cascade,
  project_id   uuid not null references projects on delete cascade,
  number       int not null,
  type         ticket_type not null default 'task',
  title        text not null check (length(title) between 1 and 500),
  description  text not null default '',
  status_id    uuid not null references statuses,
  priority     ticket_priority not null default 'medium',
  assignee_id  uuid references users on delete set null,
  reporter_id  uuid not null references users,
  parent_id    uuid references tickets on delete set null,
  sprint_id    uuid references sprints on delete set null,
  story_points numeric(5, 1) check (story_points >= 0),
  labels       text[] not null default '{}',
  custom       jsonb not null default '{}',
  rank         double precision not null,
  due_at       timestamptz,
  sla_due_at   timestamptz,
  sla_breached boolean not null default false,
  resolved_at  timestamptz,
  version      int not null default 1,           -- optimistic concurrency control
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,                      -- soft delete
  search       tsvector generated always as (
                 setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                 setweight(to_tsvector('english', coalesce(description, '')), 'B')) stored,
  unique (project_id, number)
);
create index tickets_org_recent on tickets (org_id, created_at desc, id desc) where deleted_at is null;
create index tickets_board      on tickets (project_id, status_id, rank) where deleted_at is null;
create index tickets_assignee   on tickets (assignee_id) where deleted_at is null and resolved_at is null;
create index tickets_sprint     on tickets (sprint_id) where deleted_at is null;
create index tickets_parent     on tickets (parent_id) where parent_id is not null;
create index tickets_search     on tickets using gin (search);
create index tickets_labels     on tickets using gin (labels);
create index tickets_title_trgm on tickets using gin (title gin_trgm_ops);
create index tickets_sla_watch  on tickets (sla_due_at) where resolved_at is null and not sla_breached and deleted_at is null;

create table comments (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references tickets on delete cascade,
  author_id  uuid references users on delete set null,
  body       text not null check (length(body) between 1 and 50000),
  created_at timestamptz not null default now(),
  edited_at  timestamptz
);
create index comments_ticket on comments (ticket_id, created_at);

create table ticket_links (
  from_id    uuid not null references tickets on delete cascade,
  to_id      uuid not null references tickets on delete cascade,
  kind       link_kind not null,
  created_at timestamptz not null default now(),
  primary key (from_id, to_id, kind),
  check (from_id <> to_id)
);
create index ticket_links_to on ticket_links (to_id);

create table watchers (
  ticket_id uuid not null references tickets on delete cascade,
  user_id   uuid not null references users on delete cascade,
  primary key (ticket_id, user_id)
);

-- Append-only audit trail (time-range partition candidate at scale).
create table activity (
  id         bigserial primary key,
  org_id     uuid not null,
  ticket_id  uuid references tickets on delete cascade,
  actor_id   uuid references users on delete set null,
  action     text not null,
  changes    jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index activity_ticket on activity (ticket_id, id desc);
create index activity_org    on activity (org_id, created_at desc);

-- Transactional outbox: domain events are written in the same transaction as the state change,
-- then relayed by the worker (automations, notifications, webhooks, realtime fan-out).
create table outbox (
  id           bigserial primary key,
  org_id       uuid not null,
  topic        text not null,
  payload      jsonb not null,
  created_at   timestamptz not null default now(),
  processed_at timestamptz,
  attempts     int not null default 0,
  last_error   text
);
create index outbox_pending on outbox (id) where processed_at is null;

create table notifications (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references users on delete cascade,
  org_id     uuid not null references organizations on delete cascade,
  ticket_id  uuid references tickets on delete cascade,
  kind       text not null,
  message    text not null,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user on notifications (user_id, created_at desc);

create table automation_rules (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects on delete cascade,
  name       text not null,
  trigger    text not null check (trigger in ('ticket.created', 'ticket.updated', 'ticket.status_changed')),
  conditions jsonb not null default '{}',
  actions    jsonb not null default '[]',
  enabled    boolean not null default true,
  run_count  int not null default 0,
  created_by uuid references users on delete set null,
  created_at timestamptz not null default now()
);
create index automation_rules_project on automation_rules (project_id) where enabled;

create table webhooks (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid not null references organizations on delete cascade,
  url        text not null,
  secret     text not null,
  events     text[] not null default '{}',
  active     boolean not null default true,
  created_at timestamptz not null default now()
);
