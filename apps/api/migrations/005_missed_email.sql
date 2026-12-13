-- Missed deadlines (stamped once by the minute job; the API also derives is_missed live) and opt-in email reminders.
alter table tickets add column missed_at timestamptz;
alter table users   add column email_reminders boolean not null default false;
create index tickets_missed_watch on tickets (due_at) where missed_at is null and deleted_at is null and phase in ('open', 'in_progress');
