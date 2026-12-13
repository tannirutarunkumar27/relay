import { z } from 'zod';
import type { Db } from './db.js';
import { many, one } from './db.js';
import { badRequest, conflict, notFound } from './errors.js';

export const COLORS = ['indigo', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'violet', 'slate'] as const;
export const MAX_ACTIVE = 30;

export const DEFAULT_CATEGORIES = [
  { name: 'Travel', color: 'blue', emoji: '🚆', slug: 'travel' },
  { name: 'Government', color: 'violet', emoji: '🏛️', slug: 'government' },
  { name: 'Payments', color: 'green', emoji: '💳', slug: 'payment' },
  { name: 'Exams', color: 'amber', emoji: '🎓', slug: 'exam' },
  { name: 'Work', color: 'slate', emoji: '💼', slug: 'work' },
  { name: 'Personal', color: 'pink', emoji: '🙂', slug: 'personal' },
  { name: 'Other', color: 'slate', emoji: '🏷️', slug: 'other' },
] as const;

/** Unicode-normalise, drop zero-width characters and collapse whitespace so visually identical names can't coexist. */
export const normalizeName = (s: string) => s.normalize('NFC').replace(/[​-‍⁠﻿]/g, '').replace(/\s+/g, ' ').trim();

const name = z.string().transform(normalizeName).pipe(z.string().min(1, 'Give the category a name').max(30, 'At most 30 characters'));
const color = z.enum(COLORS);
const emoji = z.string().trim().max(8).nullable();
export const createCategorySchema = z.object({ name, color: color.default('indigo'), emoji: emoji.optional() });
export const patchCategorySchema = z.object({ name: name.optional(), color: color.optional(), emoji: emoji.optional(), position: z.number().int().min(0).max(1000).optional(), archived: z.boolean().optional() });

const COLS = `c.id, c.name, c.color, c.emoji, c.slug, c.position, c.is_protected, c.archived_at,
  (select count(*)::int from tickets t where t.category_id = c.id and t.deleted_at is null) as ticket_count`;

/** Idempotent: gives a user the default categories if they have none yet (register, admin-create, CLI, lazy fallback). */
export async function seedCategories(db: Db, userId: string) {
  await db.query(`insert into categories (user_id, name, color, emoji, slug, position, is_protected)
    select $1, d.name, d.color, d.emoji, d.slug, d.pos, d.slug = 'other'
      from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::int[]) as d(name, color, emoji, slug, pos)
    on conflict do nothing`,
    [userId, DEFAULT_CATEGORIES.map((d) => d.name), DEFAULT_CATEGORIES.map((d) => d.color), DEFAULT_CATEGORIES.map((d) => d.emoji),
     DEFAULT_CATEGORIES.map((d) => d.slug), DEFAULT_CATEGORIES.map((_, i) => i)]);
}

export async function listCategories(db: Db, userId: string, includeArchived = false) {
  return many(db, `select ${COLS} from categories c where c.user_id = $1 ${includeArchived ? '' : 'and c.archived_at is null'}
    order by (c.archived_at is not null), c.position, lower(c.name)`, [userId]);
}

/** Validates that a category belongs to the user and is active; falls back to the user's "Other" when none is given. */
export async function resolveCategoryId(db: Db, userId: string, categoryId?: string | null): Promise<string> {
  if (categoryId) {
    const c = await one<{ id: string }>(db, 'select id from categories where id = $1 and user_id = $2 and archived_at is null', [categoryId, userId]);
    if (!c) throw badRequest('Unknown or archived category');
    return c.id;
  }
  let other = await one<{ id: string }>(db, "select id from categories where user_id = $1 and slug = 'other'", [userId]);
  if (!other) {
    await seedCategories(db, userId);
    other = await one<{ id: string }>(db, "select id from categories where user_id = $1 and slug = 'other'", [userId]);
  }
  return other!.id;
}

export async function createCategory(db: Db, userId: string, input: z.infer<typeof createCategorySchema>) {
  const { n } = (await one<{ n: number }>(db, 'select count(*)::int as n from categories where user_id = $1 and archived_at is null', [userId]))!;
  if (n >= MAX_ACTIVE) throw badRequest(`You can have up to ${MAX_ACTIVE} categories. Archive or delete one first.`);
  try {
    const row = await one<{ id: string }>(db, `insert into categories (user_id, name, color, emoji, position)
      values ($1, $2, $3, $4, (select coalesce(max(position), -1) + 1 from categories where user_id = $1)) returning id`,
      [userId, input.name, input.color, input.emoji || null]);
    return one(db, `select ${COLS} from categories c where c.id = $1`, [row!.id]);
  } catch (e: any) {
    if (e.code === '23505') throw conflict(`You already have a category called "${input.name}"`);
    throw e;
  }
}

export async function updateCategory(db: Db, userId: string, id: string, p: z.infer<typeof patchCategorySchema>) {
  const cur = await one<{ is_protected: boolean }>(db, 'select is_protected from categories where id = $1 and user_id = $2', [id, userId]);
  if (!cur) throw notFound('Category');
  if (p.archived === true && cur.is_protected) throw badRequest('"Other" is the fallback category and cannot be archived');
  try {
    await db.query(`update categories set name = coalesce($3, name), color = coalesce($4, color),
        emoji = case when $5::boolean then $6 else emoji end, position = coalesce($7, position),
        archived_at = case when $8::boolean is null then archived_at when $8 then coalesce(archived_at, now()) else null end
      where id = $1 and user_id = $2`,
      [id, userId, p.name ?? null, p.color ?? null, p.emoji !== undefined, p.emoji || null, p.position ?? null, p.archived ?? null]);
  } catch (e: any) {
    if (e.code === '23505') throw conflict(`You already have a category called "${p.name}"`);
    throw e;
  }
  return one(db, `select ${COLS} from categories c where c.id = $1`, [id]);
}

/** Deleting a category that still has tickets requires saying where they go. Runs inside the caller's transaction. */
export async function deleteCategory(db: Db, userId: string, id: string, moveTo?: string) {
  const cur = await one<{ is_protected: boolean }>(db, 'select is_protected from categories where id = $1 and user_id = $2', [id, userId]);
  if (!cur) throw notFound('Category');
  if (cur.is_protected) throw badRequest('"Other" is the fallback category and cannot be deleted');
  const { n } = (await one<{ n: number }>(db, 'select count(*)::int as n from tickets where category_id = $1', [id]))!;
  if (n > 0) {
    if (!moveTo) throw badRequest(`This category has ${n} ticket${n === 1 ? '' : 's'}. Choose where to move them.`, { tickets: n });
    if (moveTo === id) throw badRequest('Choose a different category to move the tickets to');
    const target = await resolveCategoryId(db, userId, moveTo);
    await db.query('update tickets set category_id = $1, updated_at = now() where category_id = $2', [target, id]);
  }
  await db.query('delete from categories where id = $1 and user_id = $2', [id, userId]);
}
