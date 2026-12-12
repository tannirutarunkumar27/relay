/**
 * Relay worker: drains the transactional outbox and runs async side effects.
 *  - realtime fan-out (Redis pub/sub -> API replicas -> WebSockets)
 *  - cache invalidation, in-app notifications, @mentions
 *  - automation rules engine (with loop protection)
 *  - signed outbound webhooks
 *  - SLA breach scanner (leader-elected via advisory lock)
 * Horizontally scalable: rows are claimed with FOR UPDATE SKIP LOCKED.
 */
import { createHmac } from 'node:crypto';
import pg from 'pg';
import type { PoolClient } from 'pg';
import { config } from './config.js';
import { many, one, pool } from './db.js';
import { migrate } from './migrate.js';
import { channelFor, invalidate, redis } from './redis.js';
import { compile } from './rql.js';
import { emit, updateTicket, type Actor } from './tickets.js';

type Event = { id: number; org_id: string; topic: string; payload: any };
const log = (msg: string, extra: object = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

async function notify(c: PoolClient, userIds: (string | null | undefined)[], orgId: string, ticketId: string, kind: string, message: string, actorId?: string | null) {
  const ids = [...new Set(userIds.filter((u): u is string => !!u && u !== actorId))];
  if (!ids.length) return;
  await c.query(`insert into notifications (user_id, org_id, ticket_id, kind, message)
    select u, $2, $3, $4, $5 from unnest($1::uuid[]) u`, [ids, orgId, ticketId, kind, message]);
  for (const u of ids) redis.publish(channelFor(orgId), JSON.stringify({ topic: 'notification', userId: u })).catch(() => {});
}

const watchersOf = async (c: PoolClient, ticketId: string) =>
  (await many<{ user_id: string }>(c, 'select user_id from watchers where ticket_id = $1', [ticketId])).map((w) => w.user_id);

async function runAutomations(c: PoolClient, ev: Event) {
  const t = ev.payload.ticket;
  if (!t || ev.payload.actor?.source === 'automation') return; // prevent automation loops
  const rules = await many(c, 'select * from automation_rules where project_id = $1 and enabled and trigger = $2', [t.project_id, ev.topic]);
  for (const rule of rules) {
    if (rule.conditions.toStatus && rule.conditions.toStatus.toLowerCase() !== ev.payload.status?.to?.toLowerCase()) continue;
    if (rule.conditions.rql) {
      const q = compile(rule.conditions.rql, { userId: t.reporter_id, paramOffset: 1 });
      const match = await one(c, `select 1 from tickets t join projects p on p.id = t.project_id join statuses s on s.id = t.status_id
        left join sprints sp on sp.id = t.sprint_id where t.id = $1 ${q.where.map((w) => `and ${w}`).join(' ')}`, [t.id, ...q.params]);
      if (!match) continue;
    }
    const actor: Actor = { id: null, source: 'automation' };
    await c.query('savepoint rule');
    try {
      for (const a of rule.actions) {
        if (a.type === 'assign') await updateTicket(c, t.id, actor, { assigneeId: a.userId });
        if (a.type === 'set_priority') await updateTicket(c, t.id, actor, { priority: a.value });
        if (a.type === 'add_label') {
          const cur = await one(c, 'select labels from tickets where id = $1', [t.id]);
          await updateTicket(c, t.id, actor, { labels: [...cur.labels, a.value] });
        }
        if (a.type === 'transition') {
          const s = await one(c, 'select id from statuses where project_id = $1 and lower(name) = lower($2)', [t.project_id, a.status]);
          if (s) await updateTicket(c, t.id, actor, { statusId: s.id });
        }
        if (a.type === 'comment') {
          await c.query('insert into comments (ticket_id, author_id, body) values ($1, null, $2)', [t.id, a.body]);
        }
        if (a.type === 'notify') await notify(c, [a.userId], ev.org_id, t.id, 'automation', a.message ?? `Rule "${rule.name}" fired on ${t.key}`);
      }
      await c.query('update automation_rules set run_count = run_count + 1 where id = $1', [rule.id]);
      await c.query('insert into activity (org_id, ticket_id, actor_id, action, changes) values ($1,$2,null,$3,$4)',
        [ev.org_id, t.id, 'automation', { rule: rule.name }]);
      await c.query('release savepoint rule');
    } catch (e) {
      await c.query('rollback to savepoint rule');
      log('automation failed', { rule: rule.id, error: String(e) });
    }
  }
}

async function handle(c: PoolClient, ev: Event) {
  const p = ev.payload;
  const t = p.ticket;
  switch (ev.topic) {
    case 'ticket.created':
      if (t.assignee_id) await notify(c, [t.assignee_id], ev.org_id, t.id, 'assigned', `You were assigned ${t.key}: ${t.title}`, p.actor?.id);
      break;
    case 'ticket.updated':
      if (p.changes.includes('assigneeId') && t.assignee_id) {
        await notify(c, [t.assignee_id], ev.org_id, t.id, 'assigned', `You were assigned ${t.key}: ${t.title}`, p.actor?.id);
      }
      break;
    case 'ticket.status_changed':
      await notify(c, await watchersOf(c, t.id), ev.org_id, t.id, 'status', `${t.key} moved ${p.status.from} → ${p.status.to}`, p.actor?.id);
      break;
    case 'comment.created': {
      const tk = await one(c, `select p.key || '-' || t.number as key from tickets t join projects p on p.id = t.project_id where t.id = $1`, [p.ticketId]);
      await notify(c, await watchersOf(c, p.ticketId), ev.org_id, p.ticketId, 'comment', `${p.actor.name} commented on ${tk?.key}`, p.actor.id);
      if (p.mentions?.length) {
        const users = await many(c, `select u.id from users u join memberships m on m.user_id = u.id and m.org_id = $1
          where u.email = any($2::citext[])`, [ev.org_id, p.mentions]);
        await notify(c, users.map((u) => u.id), ev.org_id, p.ticketId, 'mention', `${p.actor.name} mentioned you on ${tk?.key}`, p.actor.id);
      }
      break;
    }
    case 'ticket.sla_breached':
      await notify(c, [t.assignee_id, ...(await watchersOf(c, t.id))], ev.org_id, t.id, 'sla', `SLA breached on ${t.key} (${t.priority})`);
      break;
  }
  if (ev.topic.startsWith('ticket.')) await runAutomations(c, ev);
}

async function deliverWebhooks(ev: Event) {
  const hooks = await many(pool, 'select * from webhooks where org_id = $1 and active and ($2 = any(events) or $3 = any(events))', [ev.org_id, ev.topic, '*']);
  await Promise.allSettled(hooks.map(async (h) => {
    const body = JSON.stringify({ id: ev.id, topic: ev.topic, payload: ev.payload });
    const sig = createHmac('sha256', h.secret).update(body).digest('hex');
    const res = await fetch(h.url, {
      method: 'POST', body, signal: AbortSignal.timeout(5000),
      headers: { 'content-type': 'application/json', 'x-relay-signature': `sha256=${sig}`, 'x-relay-event': ev.topic, 'x-relay-delivery': String(ev.id) },
    });
    if (!res.ok) log('webhook non-2xx', { hook: h.id, status: res.status });
  }));
}

async function drain(): Promise<number> {
  const c = await pool.connect();
  const after: Event[] = [];
  try {
    await c.query('begin');
    const events = await many<Event>(c, `select id, org_id, topic, payload from outbox
      where processed_at is null and attempts < 10 order by id limit $1 for update skip locked`, [config.WORKER_BATCH]);
    for (const ev of events) {
      await c.query('savepoint ev');
      try {
        await handle(c, ev);
        await c.query('release savepoint ev');
        await c.query('update outbox set processed_at = now(), attempts = attempts + 1 where id = $1', [ev.id]);
        after.push(ev);
      } catch (e) {
        await c.query('rollback to savepoint ev');
        await c.query('update outbox set attempts = attempts + 1, last_error = $2 where id = $1', [ev.id, String(e)]);
        log('event failed', { id: ev.id, topic: ev.topic, error: String(e) });
      }
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
  // Side effects that must only happen after a durable commit.
  const orgs = new Set<string>();
  for (const ev of after) {
    orgs.add(ev.org_id);
    redis.publish(channelFor(ev.org_id), JSON.stringify({ topic: ev.topic, payload: ev.payload })).catch(() => {});
    deliverWebhooks(ev).catch((e) => log('webhook error', { error: String(e) }));
  }
  for (const o of orgs) await invalidate(`dash:${o}:*`);
  return after.length;
}

async function scanSla() {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const { locked } = (await one(c, 'select pg_try_advisory_xact_lock(424242) as locked'))!;
    if (locked) {
      const rows = await many(c, `update tickets set sla_breached = true
        where sla_due_at < now() and not sla_breached and resolved_at is null and deleted_at is null returning id, org_id`);
      for (const r of rows) {
        const ticket = await one(c, `select t.id, t.project_id, t.assignee_id, t.priority, t.title, p.key || '-' || t.number as key
          from tickets t join projects p on p.id = t.project_id where t.id = $1`, [r.id]);
        await emit(c, r.org_id, 'ticket.sla_breached', { ticket, actor: { id: null, source: 'system' } });
      }
      if (rows.length) log('sla breaches flagged', { count: rows.length });
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback').catch(() => {});
    log('sla scan failed', { error: String(e) });
  } finally {
    c.release();
  }
}

let running = true;
let wake: () => void = () => {};

async function main() {
  await migrate();
  const listener = new pg.Client({ connectionString: config.DATABASE_URL });
  await listener.connect();
  await listener.query('listen outbox');
  listener.on('notification', () => wake());
  setInterval(scanSla, 30_000).unref();
  scanSla();
  log('worker started');

  while (running) {
    try {
      const n = await drain();
      if (n > 0) continue; // keep draining while there's backlog
    } catch (e) {
      log('drain error', { error: String(e) });
    }
    await new Promise<void>((r) => { wake = r; setTimeout(r, 2000); });
  }
  await listener.end();
  await pool.end();
  redis.disconnect();
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) process.once(sig, () => { running = false; wake(); });
main().catch((e) => { console.error(e); process.exit(1); });
