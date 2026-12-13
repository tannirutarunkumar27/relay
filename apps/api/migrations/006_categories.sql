-- User-defined categories. Every user gets editable defaults; tickets point at one category (FK, never cascades).
create table categories (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references users on delete cascade,
  name         text not null check (length(name) between 1 and 30),
  color        text not null default 'indigo'
               check (color in ('indigo', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'violet', 'slate')),
  emoji        text check (emoji is null or length(emoji) <= 8),
  slug         text check (slug in ('travel', 'government', 'payment', 'exam', 'work', 'personal', 'other')),
  position     int  not null default 0,
  is_protected boolean not null default false,       -- the "Other" fallback can't be deleted or archived
  archived_at  timestamptz,
  created_at   timestamptz not null default now()
);
create unique index categories_user_name on categories (user_id, lower(btrim(name)));
create unique index categories_user_slug on categories (user_id, slug) where slug is not null;

alter table tickets add column category_id uuid references categories on delete restrict;

insert into categories (user_id, name, color, emoji, slug, position, is_protected)
select u.id, d.name, d.color, d.emoji, d.slug, d.pos, d.slug = 'other'
  from users u
 cross join (values ('Travel', 'blue', '🚆', 'travel', 0), ('Government', 'violet', '🏛️', 'government', 1),
                    ('Payments', 'green', '💳', 'payment', 2), ('Exams', 'amber', '🎓', 'exam', 3),
                    ('Work', 'slate', '💼', 'work', 4), ('Personal', 'pink', '🙂', 'personal', 5),
                    ('Other', 'slate', '🏷️', 'other', 6)) as d(name, color, emoji, slug, pos);

update tickets t set category_id = c.id from categories c where c.user_id = t.owner_id and c.slug = t.category;
alter table tickets alter column category_id set not null;
-- the old text column is no longer used; it is dropped in a later release
alter table tickets alter column category drop not null, alter column category drop default;
create index tickets_category on tickets (category_id);
