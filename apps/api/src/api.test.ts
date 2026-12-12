import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from './server.js';
import { migrate } from './migrate.js';
import { pool } from './db.js';
import { redis } from './redis.js';

let app: FastifyInstance;
const run = Date.now().toString(36);
const auth = (t: string) => ({ authorization: `Bearer ${t}` });

async function register(name: string) {
  const r = await app.inject({ method: 'POST', url: '/api/v1/auth/register',
    payload: { email: `${name}-${run}@test.dev`, name, password: 'password123', orgName: `${name} org` } });
  expect(r.statusCode).toBe(201);
  return r.json() as { token: string; user: { id: string }; orgs: { id: string }[] };
}

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  await migrate();
  app = await buildServer();
});
afterAll(async () => { await app.close(); await pool.end(); redis.disconnect(); });

describe('Relay API', () => {
  let alice: Awaited<ReturnType<typeof register>>;
  let projectId: string;
  let ticket: any;

  it('registers and authenticates', async () => {
    alice = await register('alice');
    const me = await app.inject({ url: '/api/v1/me', headers: auth(alice.token) });
    expect(me.json().orgs[0].role).toBe('owner');
    expect((await app.inject({ url: '/api/v1/me' })).statusCode).toBe(401);
    const bad = await app.inject({ method: 'POST', url: '/api/v1/auth/login', payload: { email: `alice-${run}@test.dev`, password: 'nope' } });
    expect(bad.statusCode).toBe(401);
  });

  it('creates a project with a default workflow and SLA', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/orgs/${alice.orgs[0].id}/projects`, headers: auth(alice.token),
      payload: { key: 'WEB', name: 'Website' } });
    expect(r.statusCode).toBe(201);
    projectId = r.json().id;
    const p = (await app.inject({ url: `/api/v1/projects/${projectId}`, headers: auth(alice.token) })).json();
    expect(p.statuses.map((s: any) => s.name)).toEqual(['Backlog', 'To Do', 'In Progress', 'In Review', 'Done']);
    expect(p.sla).toHaveLength(4);
  });

  it('creates tickets idempotently with sequential keys', async () => {
    const headers = { ...auth(alice.token), 'idempotency-key': `k-${run}` };
    const payload = { title: 'Login button broken', type: 'bug', priority: 'urgent', labels: ['Frontend', 'frontend'] };
    const a = await app.inject({ method: 'POST', url: `/api/v1/projects/${projectId}/tickets`, headers, payload });
    const b = await app.inject({ method: 'POST', url: `/api/v1/projects/${projectId}/tickets`, headers, payload });
    expect(a.statusCode).toBe(201);
    ticket = a.json();
    expect(b.json().id).toBe(ticket.id); // replay, not a duplicate
    expect(ticket.key).toBe('WEB-1');
    expect(ticket.labels).toEqual(['frontend']);
    expect(ticket.sla_due_at).toBeTruthy();
    const c = await app.inject({ method: 'POST', url: `/api/v1/projects/${projectId}/tickets`, headers: auth(alice.token), payload: { title: 'Second' } });
    expect(c.json().key).toBe('WEB-2');
  });

  it('rejects invalid input with a validation envelope', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/v1/projects/${projectId}/tickets`, headers: auth(alice.token), payload: { title: '' } });
    expect(r.statusCode).toBe(400);
    expect(r.json().details[0].path).toBe('title');
  });

  it('enforces optimistic concurrency', async () => {
    const ok = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token),
      payload: { title: 'Login button broken on Safari', version: ticket.version } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().version).toBe(ticket.version + 1);
    const stale = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token),
      payload: { priority: 'low', version: ticket.version } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().details.currentVersion).toBe(ticket.version + 1);
  });

  it('moves across the board and sets resolved_at on done', async () => {
    const p = (await app.inject({ url: `/api/v1/projects/${projectId}`, headers: auth(alice.token) })).json();
    const done = p.statuses.find((s: any) => s.category === 'done');
    const r = await app.inject({ method: 'POST', url: `/api/v1/tickets/${ticket.id}/move`, headers: auth(alice.token), payload: { statusId: done.id } });
    expect(r.json().status_category).toBe('done');
    expect(r.json().resolved_at).toBeTruthy();
    const detail = (await app.inject({ url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token) })).json();
    expect(detail.activity.map((a: any) => a.action)).toContain('transitioned');
  });

  it('searches with RQL and paginates', async () => {
    const org = alice.orgs[0].id;
    const q = encodeURIComponent('is:resolved label:frontend safari');
    const r = await app.inject({ url: `/api/v1/orgs/${org}/tickets?q=${q}`, headers: auth(alice.token) });
    expect(r.json().items.map((t: any) => t.key)).toEqual(['WEB-1']);
    const page = (await app.inject({ url: `/api/v1/orgs/${org}/tickets?limit=1`, headers: auth(alice.token) })).json();
    expect(page.items).toHaveLength(1);
    const page2 = (await app.inject({ url: `/api/v1/orgs/${org}/tickets?limit=1&cursor=${page.nextCursor}`, headers: auth(alice.token) })).json();
    expect(page2.items[0].id).not.toBe(page.items[0].id);
    const bad = await app.inject({ url: `/api/v1/orgs/${org}/tickets?q=bogus:1`, headers: auth(alice.token) });
    expect(bad.statusCode).toBe(400);
  });

  it('serves the dashboard', async () => {
    const r = await app.inject({ url: `/api/v1/orgs/${alice.orgs[0].id}/dashboard?projectId=${projectId}`, headers: auth(alice.token) });
    expect(r.statusCode).toBe(200);
    expect(r.json().totals.resolved).toBe(1);
    expect(r.json().trend).toHaveLength(30);
  });

  it('isolates tenants', async () => {
    const mallory = await register('mallory');
    const h = auth(mallory.token);
    expect((await app.inject({ url: `/api/v1/tickets/${ticket.id}`, headers: h })).statusCode).toBe(403);
    expect((await app.inject({ url: `/api/v1/projects/${projectId}/board`, headers: h })).statusCode).toBe(403);
    expect((await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: h, payload: { title: 'x' } })).statusCode).toBe(403);
    // Cannot assign a ticket to someone outside the org
    const r = await app.inject({ method: 'PATCH', url: `/api/v1/tickets/${ticket.id}`, headers: auth(alice.token), payload: { assigneeId: mallory.user.id } });
    expect(r.statusCode).toBe(400);
  });

  it('writes outbox events transactionally', async () => {
    const { rows } = await pool.query("select topic from outbox where payload->'ticket'->>'id' = $1 order by id", [ticket.id]);
    expect(rows.map((r) => r.topic)).toEqual(['ticket.created', 'ticket.updated', 'ticket.updated', 'ticket.status_changed']);
  });
});
