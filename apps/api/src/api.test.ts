import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './server.js';
import { migrate } from './migrate.js';
import { pool } from './db.js';
import { redis } from './redis.js';
import { config } from './config.js';
import { hashPassword } from './auth.js';
import { sendDueReminders } from './reminders.js';
import { markMissed } from './tickets.js';
import { seedCategories } from './categories.js';
import { setPushTransport } from './push.js';

let app: FastifyInstance;
const run = Date.now().toString(36);
const PW = 'correct-horse-battery';
const auth = (t: string) => ({ authorization: `Bearer ${t}` });
const inHours = (h: number) => new Date(Date.now() + h * 3600_000).toISOString();

async function makeUser(name: string, role: 'admin' | 'user' = 'user') {
  const username = `${name}-${run}`;
  const { rows } = await pool.query(
    "insert into users (username, name, role, password_hash) values ($1,$2,$3,$4) returning id", [username, name, role, await hashPassword(PW)]);
  await seedCategories(pool, rows[0].id);
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password: PW } });
  expect(r.statusCode).toBe(200);
  return { id: rows[0].id as string, username, token: r.json().token as string };
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  await migrate();
  app = await buildServer();
});
afterAll(async () => { await app.close(); await pool.end(); redis.disconnect(); });

describe('Relay Personal API', () => {
  let alice: Awaited<ReturnType<typeof makeUser>>;
  let bob: Awaited<ReturnType<typeof makeUser>>;
  let admin: Awaited<ReturnType<typeof makeUser>>;
  let ticket: any;
  let travelId = '';

  it('logs in with username/password and rejects bad credentials', async () => {
    alice = await makeUser('alice');
    bob = await makeUser('bob');
    admin = await makeUser('boss', 'admin');
    travelId = (await pool.query("select id from categories where user_id = $1 and slug = 'travel'", [alice.id])).rows[0].id;
    const bad = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: alice.username, password: 'nope-nope-nope' } });
    expect(bad.statusCode).toBe(401);
    const ghost = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: 'nobody-here', password: PW } });
    expect(ghost.statusCode).toBe(401);
    expect(ghost.json().message).toBe(bad.json().message); // no user enumeration
    expect((await app.inject({ url: '/api/v1/tickets' })).statusCode).toBe(401);
  });

  it('creates tickets with per-user numbering, checklist and default reminders', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: {
      title: 'Book Tatkal AC ticket', categoryId: travelId, priority: 'urgent', dueAt: inHours(30),
      description: 'Hyderabad → Delhi', checklist: ['IRCTC login ready', 'Passenger list saved'] } });
    expect(r.statusCode).toBe(201);
    ticket = r.json();
    expect(ticket.key).toBe('TKT-1');
    expect(ticket.phase).toBe('open');
    expect(ticket.checklist_total).toBe(2);
    expect(ticket.remind_before).toEqual([1440, 60, 10, 0]);
    expect(ticket.category_name).toBe('Travel');
    const second = await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'Pay electricity bill' } });
    expect(second.json().category_slug).toBe('other'); // no category given: the user's "Other"
    expect(second.json().key).toBe('TKT-2');
    const bobFirst = await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(bob.token), payload: { title: 'Bob private task' } });
    expect(bobFirst.json().key).toBe('TKT-1'); // numbering is per user
    const { rows } = await pool.query('select offset_min from reminders where ticket_id = $1 order by offset_min desc', [ticket.id]);
    expect(rows.map((x) => x.offset_min)).toEqual([1440, 60, 10, 0]);
  });

  it('validates input', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: '', linkUrl: 'javascript:alert(1)' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().details.map((d: any) => d.path)).toEqual(expect.arrayContaining(['title']));
  });

  it('moves through phases, stamping done/closed times and reopening cleanly', async () => {
    const patch = (payload: object) => app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token), payload });
    let t = (await patch({ phase: 'in_progress' })).json();
    expect(t.phase).toBe('in_progress');
    t = (await patch({ phase: 'done' })).json();
    expect(t.done_at).toBeTruthy();
    expect(t.closed_at).toBeNull();
    const pending = await pool.query('select count(*)::int as n from reminders where ticket_id = $1 and sent_at is null', [ticket.id]);
    expect(pending.rows[0].n).toBe(0); // done tickets stop reminding
    t = (await patch({ phase: 'closed' })).json();
    expect(t.closed_at).toBeTruthy();
    t = (await patch({ phase: 'open' })).json();
    expect(t.done_at).toBeNull();
    expect(t.closed_at).toBeNull();
    const again = await pool.query('select count(*)::int as n from reminders where ticket_id = $1 and sent_at is null', [ticket.id]);
    expect(again.rows[0].n).toBe(4); // reopening re-arms reminders
    ticket = t;
  });

  it('rejects stale edits with 409 (optimistic concurrency)', async () => {
    const ok = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token), payload: { title: 'Book Tatkal AC (Rajdhani)', version: ticket.version } });
    expect(ok.statusCode).toBe(200);
    const stale = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token), payload: { priority: 'low', version: ticket.version } });
    expect(stale.statusCode).toBe(409);
    ticket = ok.json();
  });

  it('keeps checklist, comments and an activity trail on the ticket', async () => {
    await app.inject({ method: 'POST', url: `/api/v1/tickets/${ticket.id}/comments`, headers: auth(alice.token), payload: { body: 'Tatkal opens at 10:00 sharp' } });
    const d = (await app.inject({ url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token) })).json();
    expect(d.comments[0].body).toContain('10:00');
    const item = d.checklist[0];
    const toggled = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}/checklist/${item.id}`, headers: auth(alice.token), payload: { done: true } });
    expect(toggled.json().done).toBe(true);
    const actions = d.activity.map((a: any) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['created', 'phase', 'updated', 'commented']));
  });

  it('keeps every user’s tickets private', async () => {
    for (const [method, url, payload] of [
      ['GET', `/api/v1/tickets/${ticket.id}`, undefined],
      ['PATCH', `/api/v1/tickets/${ticket.id}`, { title: 'hijack' }],
      ['DELETE', `/api/v1/tickets/${ticket.id}`, undefined],
      ['POST', `/api/v1/tickets/${ticket.id}/comments`, { body: 'hi' }],
      ['POST', `/api/v1/tickets/${ticket.id}/snooze`, { minutes: 5 }],
    ] as const) {
      const r = await app.inject({ method, url, headers: auth(bob.token), payload });
      expect(r.statusCode, `${method} ${url}`).toBe(404);
    }
    const list = (await app.inject({ url: '/api/v1/tickets', headers: auth(bob.token) })).json().items;
    expect(list.every((t: any) => t.title === 'Bob private task')).toBe(true);
    // not even admins can read other people's tickets
    expect((await app.inject({ url: `/api/v1/tickets/${ticket.id}`, headers: auth(admin.token) })).statusCode).toBe(404);
  });

  it('summarises what is due and filters the list', async () => {
    await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'Already late', dueAt: inHours(-3) } });
    const s = (await app.inject({ url: '/api/v1/tickets/summary', headers: auth(alice.token) })).json();
    expect(s.missed).toBe(1);
    expect(s.next.title).toContain('Book Tatkal');
    const missedList = (await app.inject({ url: '/api/v1/tickets?due=missed', headers: auth(alice.token) })).json().items;
    expect(missedList.map((t: any) => t.title)).toEqual(['Already late']);
    const found = (await app.inject({ url: `/api/v1/tickets?q=${encodeURIComponent('electricity')}`, headers: auth(alice.token) })).json().items;
    expect(found).toHaveLength(1);
  });

  it('snoozes by scheduling an extra reminder', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/tickets/${ticket.id}/snooze`, headers: auth(alice.token), payload: { minutes: 15 } });
    expect(r.statusCode).toBe(200);
    const { rows } = await pool.query('select fire_at from reminders where ticket_id = $1 and offset_min = -15', [ticket.id]);
    expect(new Date(rows[0].fire_at).getTime() - Date.now()).toBeGreaterThan(14 * 60_000);
  });

  it('sends due reminder emails once, and skips quietly without an address', async () => {
    const mine = await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(bob.token), payload: { title: 'Submit scholarship form', dueAt: inHours(1), remindBefore: [60] } });
    const bt = mine.json();
    await pool.query("update reminders set fire_at = now() - interval '1 minute' where ticket_id = $1", [bt.id]);
    // no reminder email set -> skipped, not retried forever
    config.RESEND_API_KEY = 're_test';
    const first = await sendDueReminders();
    expect(first.skipped).toBeGreaterThanOrEqual(1);
    const sentFetch = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', sentFetch);
    // an address alone is not enough: email reminders are opt-in
    await app.inject({ method: 'PATCH', url: '/api/v1/me', headers: auth(bob.token), payload: { reminderEmail: 'bob@example.com' } });
    await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${bt.id}`, headers: auth(bob.token), payload: { remindBefore: [45] } });
    await pool.query("update reminders set fire_at = now() - interval '1 minute' where ticket_id = $1", [bt.id]);
    expect((await sendDueReminders()).sent).toBe(0);
    expect(sentFetch).not.toHaveBeenCalled();
    await app.inject({ method: 'PATCH', url: '/api/v1/me', headers: auth(bob.token), payload: { emailReminders: true } });
    await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${bt.id}`, headers: auth(bob.token), payload: { remindBefore: [30] } });
    await pool.query("update reminders set fire_at = now() - interval '1 minute' where ticket_id = $1", [bt.id]);
    const sent = await sendDueReminders();
    expect(sent.sent).toBe(1);
    const body = JSON.parse((sentFetch.mock.calls[0] as any)[1].body);
    expect(body.to).toEqual(['bob@example.com']);
    expect(body.subject).toContain('Submit scholarship form');
    expect((await sendDueReminders()).sent).toBe(0); // idempotent
    vi.unstubAllGlobals();
    config.RESEND_API_KEY = '';
  });

  it('protects the cron endpoint with a secret', async () => {
    process.env.CRON_SECRET = 'cron-test-secret';
    expect((await app.inject({ url: '/api/v1/internal/remind' })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/v1/internal/remind', headers: auth('cron-test-secret') })).statusCode).toBe(200);
  });

  it('lets only admins manage accounts, and disabling takes effect immediately', async () => {
    expect((await app.inject({ url: '/api/v1/admin/users', headers: auth(alice.token) })).statusCode).toBe(403);
    const username = `kid-${run}`;
    const created = await app.inject({ method: 'POST', url: '/api/v1/admin/users', headers: auth(admin.token), payload: { username, name: 'Kid' } });
    expect(created.statusCode).toBe(201);
    const { user, temporaryPassword } = created.json();
    expect(temporaryPassword).toHaveLength(16);
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username, password: temporaryPassword } });
    expect(login.statusCode).toBe(200);
    const kidToken = login.json().token;
    expect((await app.inject({ url: '/api/v1/tickets', headers: auth(kidToken) })).statusCode).toBe(200);
    await app.inject({ method: 'PATCH', url: `/api/v1/admin/users/${user.id}`, headers: auth(admin.token), payload: { isActive: false } });
    expect((await app.inject({ url: '/api/v1/tickets', headers: auth(kidToken) })).statusCode).toBe(401);
    const self = await app.inject({ method: 'PATCH', url: `/api/v1/admin/users/${admin.id}`, headers: auth(admin.token), payload: { isActive: false } });
    expect(self.statusCode).toBe(400);
    const reset = await app.inject({ method: 'POST', url: `/api/v1/admin/users/${user.id}/reset-password`, headers: auth(admin.token) });
    expect(reset.json().temporaryPassword).toBeTruthy();
  });

  it('lets a user change their own password', async () => {
    const wrong = await app.inject({ method: 'POST', url: '/api/v1/me/password', headers: auth(bob.token), payload: { current: 'wrong-wrong-wrong', next: 'a-brand-new-passphrase' } });
    expect(wrong.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/me/password', headers: auth(bob.token), payload: { current: PW, next: 'a-brand-new-passphrase' } });
    expect(ok.statusCode).toBe(200);
    const login = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { username: bob.username, password: 'a-brand-new-passphrase' } });
    expect(login.statusCode).toBe(200);
  });

  it('lets anyone sign up, as a plain user with private tickets', async () => {
    const username = `newbie-${run}`;
    const weak = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username, name: 'Newbie', password: 'short' } });
    expect(weak.statusCode).toBe(400);
    const ok = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username, name: 'Newbie', password: 'a-long-enough-pass', role: 'admin' } });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().user.role).toBe('user'); // can't self-register as admin
    const dup = await app.inject({ method: 'POST', url: '/api/v1/auth/register', payload: { username, name: 'Again', password: 'a-long-enough-pass' } });
    expect(dup.statusCode).toBe(409);
    const list = (await app.inject({ url: '/api/v1/tickets', headers: auth(ok.json().token) })).json().items;
    expect(list).toEqual([]);
    expect((await app.inject({ url: '/api/v1/admin/users', headers: auth(ok.json().token) })).statusCode).toBe(403);
  });

  it('marks a ticket Missed once its deadline passes, and clears it with a new deadline or by finishing it', async () => {
    const mk = async (extra: object) => (await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'Missed demo', ...extra } })).json();
    const late = await mk({ dueAt: inHours(-2) });
    expect(late.is_missed).toBe(true);
    expect(late.late_minutes).toBeGreaterThanOrEqual(119);
    const fine = await mk({ dueAt: inHours(5) });
    expect(fine.is_missed).toBe(false);
    expect(fine.late_minutes).toBeNull();

    expect(await markMissed(pool)).toBeGreaterThanOrEqual(1);
    expect(await markMissed(pool)).toBe(0); // idempotent
    const detail = (await app.inject({ url: `/api/v1/tickets/${late.id}`, headers: auth(alice.token) })).json();
    expect(detail.missed_at).toBeTruthy();
    expect(detail.activity.filter((a: any) => a.action === 'missed')).toHaveLength(1);
    const byPhase = (await app.inject({ url: '/api/v1/tickets?phase=missed', headers: auth(alice.token) })).json().items;
    expect(byPhase.map((t: any) => t.id)).toContain(late.id);

    const moved = (await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${late.id}`, headers: auth(alice.token), payload: { dueAt: inHours(3) } })).json();
    expect(moved.is_missed).toBe(false);
    expect(moved.missed_at).toBeNull();

    const finished = await mk({ dueAt: inHours(-1) });
    await markMissed(pool);
    const done = (await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${finished.id}`, headers: auth(alice.token), payload: { phase: 'done' } })).json();
    expect(done.is_missed).toBe(false);
    expect(done.missed_at).toBeNull();
  });

  it('deletes and restores tickets, and only for their owner', async () => {
    const t = (await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'Delete me', dueAt: inHours(4) } })).json();
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/tickets/${t.id}`, headers: auth(alice.token) })).statusCode).toBe(204);
    expect((await app.inject({ url: `/api/v1/tickets/${t.id}`, headers: auth(alice.token) })).statusCode).toBe(404);
    const gone = await pool.query('select count(*)::int as n from reminders where ticket_id = $1 and sent_at is null', [t.id]);
    expect(gone.rows[0].n).toBe(0);
    expect((await app.inject({ method: 'POST', url: `/api/v1/tickets/${t.id}/restore`, headers: auth(bob.token) })).statusCode).toBe(404);
    const back = await app.inject({ method: 'POST', url: `/api/v1/tickets/${t.id}/restore`, headers: auth(alice.token) });
    expect(back.statusCode).toBe(200);
    expect(back.json().title).toBe('Delete me');
    const rearmed = await pool.query('select count(*)::int as n from reminders where ticket_id = $1 and sent_at is null', [t.id]);
    expect(rearmed.rows[0].n).toBeGreaterThan(0);
  });

  it('keeps a ticket history readable: five reminder edits become one row', async () => {
    const t = (await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'History demo', dueAt: inHours(30) } })).json();
    let version = t.version;
    for (const set of [[60, 10, 0], [60, 0], [60], [1440, 60], [180]]) {
      const r = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${t.id}`, headers: auth(alice.token), payload: { remindBefore: set, version } });
      version = r.json().version;
    }
    const d = (await app.inject({ url: `/api/v1/tickets/${t.id}`, headers: auth(alice.token) })).json();
    const edits = d.activity.filter((a: any) => a.action === 'updated');
    expect(edits).toHaveLength(1);
    expect(edits[0].changes.remindBefore).toEqual({ from: [1440, 60, 10, 0], to: [180] });
    const raw = await pool.query("select count(*)::int as n from ticket_activity where ticket_id = $1 and action = 'updated'", [t.id]);
    expect(raw.rows[0].n).toBe(5); // nothing is lost in the database
  });

  it('manages user-defined categories', async () => {
    const list = (await app.inject({ url: '/api/v1/categories', headers: auth(alice.token) })).json().items;
    expect(list.map((c: any) => c.name)).toEqual(['Travel', 'Government', 'Payments', 'Exams', 'Work', 'Personal', 'Other']);
    const made = await app.inject({ method: 'POST', url: '/api/v1/categories', headers: auth(alice.token), payload: { name: '  Visa   Appointments ', color: 'teal', emoji: '🛂' } });
    expect(made.statusCode).toBe(201);
    expect(made.json().name).toBe('Visa Appointments');
    const dup = await app.inject({ method: 'POST', url: '/api/v1/categories', headers: auth(alice.token), payload: { name: 'visa appointments' } });
    expect(dup.statusCode).toBe(409); // case-insensitive
    const zw = await app.inject({ method: 'POST', url: '/api/v1/categories', headers: auth(alice.token), payload: { name: 'Visa\u200B Appointments' } });
    expect(zw.statusCode).toBe(409); // invisible characters can't create look-alikes
    expect((await app.inject({ method: 'POST', url: '/api/v1/categories', headers: auth(alice.token), payload: { name: 'x', color: 'neon' } })).statusCode).toBe(400);

    const cat = made.json();
    const t = (await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'Visa slot', categoryId: cat.id } })).json();
    expect(t.category_name).toBe('Visa Appointments');
    // another user cannot use it, and an unknown id is rejected
    expect((await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(bob.token), payload: { title: 'sneaky', categoryId: cat.id } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/categories/${cat.id}`, headers: auth(bob.token), payload: { name: 'hijack' } })).statusCode).toBe(404);

    // deleting a used category needs a destination
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/categories/${cat.id}`, headers: auth(alice.token) })).statusCode).toBe(400);
    const moved = await app.inject({ method: 'DELETE', url: `/api/v1/categories/${cat.id}?moveTo=${travelId}`, headers: auth(alice.token) });
    expect(moved.statusCode).toBe(204);
    expect((await app.inject({ url: `/api/v1/tickets/${t.id}`, headers: auth(alice.token) })).json().category_name).toBe('Travel');

    // archived categories can't be assigned; "Other" is protected
    const arch = (await app.inject({ method: 'POST', url: '/api/v1/categories', headers: auth(alice.token), payload: { name: 'Old stuff' } })).json();
    await app.inject({ method: 'PATCH', url: `/api/v1/categories/${arch.id}`, headers: auth(alice.token), payload: { archived: true } });
    expect((await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'nope', categoryId: arch.id } })).statusCode).toBe(400);
    const other = (await app.inject({ url: '/api/v1/categories', headers: auth(alice.token) })).json().items.find((c: any) => c.slug === 'other');
    expect((await app.inject({ method: 'DELETE', url: `/api/v1/categories/${other.id}`, headers: auth(alice.token) })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/categories/${other.id}`, headers: auth(alice.token), payload: { archived: true } })).statusCode).toBe(400);
  });

  it('sends phone push notifications to the owner, prunes dead devices, and stays private', async () => {
    const sub = (n: string) => ({ endpoint: `https://push.example.test/${run}/${n}`, keys: { p256dh: 'p256dh-key-for-tests-' + n, auth: 'auth-secret-' + n } });
    // push is off until the server has VAPID keys
    expect((await app.inject({ method: 'POST', url: '/api/v1/push/subscribe', headers: auth(alice.token), payload: sub('a') })).statusCode).toBe(503);
    config.VAPID_PUBLIC_KEY = 'pub'; config.VAPID_PRIVATE_KEY = 'priv';
    const calls: any[] = [];
    setPushTransport(async (s, payload, opts) => { calls.push({ s, payload, opts }); if (s.endpoint.endsWith('/dead')) throw Object.assign(new Error('gone'), { statusCode: 410 }); });
    try {
      expect((await app.inject({ method: 'POST', url: '/api/v1/push/subscribe', headers: auth(alice.token), payload: sub('a') })).statusCode).toBe(201);
      expect((await app.inject({ method: 'POST', url: '/api/v1/push/subscribe', headers: auth(alice.token), payload: { ...sub('x'), endpoint: 'http://insecure.test/x' } })).statusCode).toBe(400);
      await app.inject({ method: 'POST', url: '/api/v1/push/subscribe', headers: auth(alice.token), payload: sub('dead') });
      expect((await app.inject({ url: '/api/v1/push/status', headers: auth(alice.token) })).json().subscriptions).toBe(2);
      expect((await app.inject({ url: '/api/v1/push/status', headers: auth(bob.token) })).json().subscriptions).toBe(0);

      // a due reminder reaches only Alice's devices, with high urgency and a short TTL for the final minutes
      const t = (await app.inject({ method: 'POST', url: '/api/v1/tickets', headers: auth(alice.token), payload: { title: 'Tatkal now', dueAt: inHours(0.1), remindBefore: [5] } })).json();
      await pool.query("update reminders set fire_at = now() - interval '1 minute' where ticket_id = $1", [t.id]);
      const r = await sendDueReminders();
      expect(r.sent).toBeGreaterThanOrEqual(1);
      const mine = calls.filter((c) => c.payload.title.includes('Tatkal now'));
      expect(mine).toHaveLength(2); // two devices tried
      expect(mine[0].opts).toEqual({ urgency: 'high', ttl: 300 });
      expect(mine[0].payload.url).toBe(`/?ticket=${t.id}`);
      expect((await app.inject({ url: '/api/v1/push/status', headers: auth(alice.token) })).json().subscriptions).toBe(1); // the 410 device was pruned
      expect((await sendDueReminders()).sent).toBe(0); // idempotent

      const test = await app.inject({ method: 'POST', url: '/api/v1/push/test', headers: auth(alice.token) });
      expect(test.json().sent).toBe(1);
      expect((await app.inject({ method: 'DELETE', url: '/api/v1/push/subscribe', headers: auth(bob.token), payload: { endpoint: sub('a').endpoint } })).statusCode).toBe(204);
      expect((await app.inject({ url: '/api/v1/push/status', headers: auth(alice.token) })).json().subscriptions).toBe(1); // Bob can't remove Alice's device
    } finally {
      setPushTransport(null); config.VAPID_PUBLIC_KEY = ''; config.VAPID_PRIVATE_KEY = '';
    }
  });
});
