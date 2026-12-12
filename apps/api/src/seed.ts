import { hashPassword } from './auth.js';
import { many, one, pool, tx } from './db.js';
import { migrate } from './migrate.js';
import { redis } from './redis.js';
import { createTicket, updateTicket } from './tickets.js';

const PEOPLE = [
  ['demo@relay.dev', 'Demo User'], ['maya@relay.dev', 'Maya Chen'],
  ['raj@relay.dev', 'Raj Patel'], ['lee@relay.dev', 'Lee Okafor'],
] as const;

const ENG_TITLES = [
  'OAuth login fails on Safari 18', 'Add dark mode to settings', 'Migrate billing to usage-based pricing',
  'Search results ignore archived projects', 'p95 latency regression on /board', 'Rate limit webhooks per tenant',
  'Bulk edit tickets from list view', 'Keyboard shortcuts cheat sheet', 'Flaky test: sprint rollover',
  'CSV export of filtered tickets', 'Audit log retention policy', 'SAML SSO for enterprise orgs',
  'Notification digest emails', 'Mobile-friendly ticket drawer', 'Upgrade Postgres to 17',
  'Crash when description has emoji', 'Add story points to cards', 'Board WIP limit warnings',
  'GraphQL gateway spike', 'Reduce bundle size below 200kb', 'Improve onboarding checklist',
  'Two-factor authentication', 'Slack integration for alerts', 'Drag & drop jitter on Firefox',
  'Timezone bug in due dates', 'Release notes generator', 'Dashboard caching layer',
  'Custom fields per project', 'Rename statuses without breaking filters', 'API tokens with scopes',
  'Fix N+1 in comments endpoint', 'Accessibility audit for board', 'Epic progress roll-up',
  'Sprint velocity chart', 'Data residency (EU region)', 'Archive old projects',
];
const SUP_TITLES = [
  'Customer cannot reset password', 'Invoice shows wrong currency', 'Request: add teammate seats',
  'Export stuck at 99%', 'SSO login loop for Acme Corp', 'Webhook deliveries failing', 'Account deletion request',
  'Refund for duplicate charge', 'Slow board for large project', 'Feature request: Gantt view',
  'Email notifications not arriving', 'Data import from Jira CSV', 'Permissions: viewer can edit?',
  'API returns 500 on bulk update', 'Change billing owner', 'Locked out after 2FA reset',
  'Question about SLA policies', 'Attachment upload fails', 'Calendar sync broken', 'Need audit export for SOC2',
];

const pick = <T,>(a: readonly T[], i: number) => a[i % a.length];

async function main() {
  await migrate();
  if (await one(pool, "select 1 from users where email = 'demo@relay.dev'")) {
    console.log('Seed data already present (demo@relay.dev). Skipping.');
    return;
  }
  const hash = await hashPassword('password123');
  await tx(async (c) => {
    const users: string[] = [];
    for (const [email, name] of PEOPLE) {
      users.push((await one(c, 'insert into users (email, name, password_hash) values ($1,$2,$3) returning id', [email, name, hash]))!.id);
    }
    const org = (await one(c, "insert into organizations (name, slug) values ('Acme Inc', 'acme') returning id"))!.id;
    await c.query(`insert into memberships select $1, u, r::member_role from unnest($2::uuid[], $3::text[]) as x(u, r)`,
      [org, users, ['owner', 'admin', 'member', 'member']]);

    const mkProject = async (key: string, name: string, kind: string, wf: [string, string][], description: string) => {
      const p = (await one(c, 'insert into projects (org_id, key, name, kind, lead_id, description) values ($1,$2,$3,$4,$5,$6) returning id',
        [org, key, name, kind, users[0], description]))!.id;
      for (const [i, [n, cat]] of wf.entries()) {
        await c.query('insert into statuses (project_id, name, category, position, wip_limit) values ($1,$2,$3,$4,$5)',
          [p, n, cat, i, n === 'In Progress' ? 6 : null]);
      }
      await c.query(`insert into sla_policies values ($1,'urgent',240),($1,'high',1440),($1,'medium',4320),($1,'low',10080)`, [p]);
      return p;
    };
    const eng = await mkProject('ENG', 'Engineering', 'software',
      [['Backlog', 'todo'], ['To Do', 'todo'], ['In Progress', 'in_progress'], ['In Review', 'in_progress'], ['Done', 'done']],
      'Core product engineering');
    const sup = await mkProject('SUP', 'Customer Support', 'service_desk',
      [['Open', 'todo'], ['In Progress', 'in_progress'], ['Waiting for Customer', 'in_progress'], ['Resolved', 'done']],
      'Customer-facing service desk');

    const sprint = (await one(c, `insert into sprints (project_id, name, goal, state, starts_at, ends_at)
      values ($1, 'Sprint 14', 'Ship SSO + performance fixes', 'active', now() - interval '5 days', now() + interval '9 days') returning id`, [eng]))!.id;
    await c.query(`insert into sprints (project_id, name, goal) values ($1, 'Sprint 15', 'Billing v2')`, [eng]);

    const epic = await createTicket(c, eng, { id: users[0] }, {
      title: 'Enterprise readiness', description: 'SSO, audit, data residency.', type: 'epic', priority: 'high',
      labels: ['enterprise'], custom: {},
    } as any);

    const prios = ['urgent', 'high', 'medium', 'medium', 'low', 'high', 'medium', 'low'] as const;
    const types = ['bug', 'story', 'task', 'story', 'bug', 'task'] as const;
    const labelSets = [['frontend'], ['backend'], ['backend', 'perf'], ['frontend', 'a11y'], ['infra'], ['security'], []];

    const seedProject = async (projectId: string, titles: string[], typesFor: readonly string[], isSupport: boolean) => {
      const statuses = await many(c, 'select id, category from statuses where project_id = $1 order by position', [projectId]);
      for (const [i, title] of titles.entries()) {
        const t = await createTicket(c, projectId, { id: pick(users, i + 1) }, {
          title, description: `Context for **${title}**.\n\nAcceptance criteria:\n- [ ] works\n- [ ] tested`,
          type: pick(typesFor, i) as any, priority: pick(prios, i), labels: isSupport ? ['customer'] : pick(labelSets, i),
          assigneeId: i % 5 === 4 ? null : pick(users, i), storyPoints: isSupport ? null : pick([1, 2, 3, 5, 8], i),
          sprintId: !isSupport && i < 16 ? sprint : null, parentId: !isSupport && /SSO|Audit|residency|tokens/.test(title) ? epic!.id : null,
          dueAt: i % 4 === 0 ? new Date(Date.now() + (i - 10) * 86400e3).toISOString() : null, custom: {},
        } as any);
        const ageDays = (i * 11 + (isSupport ? 5 : 2)) % 29 + 1;
        const status = statuses[(i * 3) % statuses.length];
        await updateTicket(c, t!.id, { id: pick(users, i) }, { statusId: status.id });
        // Backdate for realistic analytics.
        await c.query(`update tickets set created_at = now() - make_interval(days => $2), updated_at = now() - make_interval(hours => $3),
            resolved_at = case when resolved_at is not null then now() - make_interval(days => $2) + make_interval(hours => $4) end,
            sla_due_at = sla_due_at - make_interval(hours => $2 * 3)
          where id = $1`, [t!.id, ageDays, i % 48, 6 + (i * 13) % (ageDays * 24)]);
        if (i % 3 === 0) {
          await c.query('insert into comments (ticket_id, author_id, body) values ($1,$2,$3)',
            [t!.id, pick(users, i + 2), 'I can reproduce this. Looking into it now.']);
        }
      }
    };
    await seedProject(eng, ENG_TITLES, types, false);
    await seedProject(sup, SUP_TITLES, ['request', 'incident', 'request', 'bug'], true);
    await c.query(`update tickets set sla_breached = true where sla_due_at < now() and resolved_at is null`);
    await c.query('update outbox set processed_at = now()'); // don't replay seed events

    await c.query(`insert into automation_rules (project_id, name, trigger, conditions, actions, created_by) values
      ($1, 'Urgent bugs → triage', 'ticket.created', '{"rql":"type:bug priority:urgent"}',
       $3::jsonb, $4),
      ($2, 'Auto-tag incidents', 'ticket.created', '{"rql":"type:incident"}',
       '[{"type":"add_label","value":"incident"},{"type":"set_priority","value":"high"}]', $4)`,
      [eng, sup, JSON.stringify([{ type: 'add_label', value: 'triage' }, { type: 'assign', userId: users[1] }]), users[0]]);
  });
  console.log('Seeded. Log in with demo@relay.dev / password123');
}

main().then(async () => { await pool.end(); redis.disconnect(); }).catch((e) => { console.error(e); process.exit(1); });
