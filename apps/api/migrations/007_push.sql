-- Web Push subscriptions (one row per browser/device).
create table push_subscriptions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references users on delete cascade,
  endpoint        text not null unique,
  p256dh          text not null,
  auth            text not null,
  user_agent      text,
  created_at      timestamptz not null default now(),
  last_success_at timestamptz,
  failed_at       timestamptz,
  failure_count   int not null default 0
);
create index push_subscriptions_user on push_subscriptions (user_id);
