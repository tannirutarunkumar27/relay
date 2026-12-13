-- Relay Personal: one person's tickets. Replaces the multi-tenant team schema (kept in git tag `team-edition`).
-- Destructive for team-edition data by design.
drop schema if exists analytics cascade;
drop table if exists webhooks, automation_rules, notifications, outbox, activity, watchers, ticket_links,
  comments, tickets, sla_policies, sprints, statuses, projects, memberships, organizations cascade;
drop function if exists outbox_notify() cascade;
drop type if exists member_role, status_category, ticket_type, ticket_priority, sprint_state, link_kind cascade;

delete from users;
alter table users drop column if exists email;
alter table users
  add column username        citext not null unique,
  add column role            text   not null default 'user' check (role in ('admin', 'user')),
  add column is_active       boolean not null default true,
  add column reminder_email  citext,
  add column timezone        text   not null default 'Asia/Kolkata',
  add column ticket_seq      int    not null default 0,
  add column password_changed_at timestamptz;

create type ticket_phase    as enum ('open', 'in_progress', 'done', 'closed');
create type ticket_priority as enum ('urgent', 'high', 'medium', 'low');

create table tickets (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid not null references users on delete cascade,
  number       int  not null,
  title        text not null check (length(title) between 1 and 300),
  description  text not null default '',
  phase        ticket_phase    not null default 'open',
  priority     ticket_priority not null default 'medium',
  category     text not null default 'other'
               check (category in ('travel', 'government', 'payment', 'exam', 'work', 'personal', 'other')),
  due_at       timestamptz,
  remind_before int[] not null default '{1440,60,10,0}',   -- minutes before due_at
  link_url     text check (link_url is null or link_url ~* '^https?://'),
  done_at      timestamptz,
  closed_at    timestamptz,
  version      int  not null default 1,                    -- optimistic concurrency
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz,
  unique (owner_id, number)
);
create index tickets_owner_phase_due on tickets (owner_id, phase, due_at) where deleted_at is null;
create index tickets_title_trgm      on tickets using gin (title gin_trgm_ops);

create table ticket_checklist (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references tickets on delete cascade,
  text       text not null check (length(text) between 1 and 300),
  done       boolean not null default false,
  position   int not null default 0,
  created_at timestamptz not null default now()
);
create index ticket_checklist_ticket on ticket_checklist (ticket_id, position);

create table ticket_comments (
  id         uuid primary key default gen_random_uuid(),
  ticket_id  uuid not null references tickets on delete cascade,
  author_id  uuid references users on delete set null,
  body       text not null check (length(body) between 1 and 20000),
  created_at timestamptz not null default now()
);
create index ticket_comments_ticket on ticket_comments (ticket_id, created_at);

create table ticket_activity (
  id         bigserial primary key,
  ticket_id  uuid not null references tickets on delete cascade,
  actor_id   uuid references users on delete set null,
  action     text not null,
  changes    jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index ticket_activity_ticket on ticket_activity (ticket_id, id desc);

-- Scheduled email/in-app reminders. offset_min >= 0: "N minutes before due"; < 0: a snooze (-N minutes from when snoozed).
create table reminders (
  id         bigserial primary key,
  ticket_id  uuid not null references tickets on delete cascade,
  offset_min int  not null,
  fire_at    timestamptz not null,
  sent_at    timestamptz,
  attempts   int  not null default 0,
  last_error text,
  unique (ticket_id, offset_min)
);
create index reminders_pending on reminders (fire_at) where sent_at is null;
