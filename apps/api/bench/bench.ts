import pg from 'pg';
import { compile } from '../src/rql.ts';
import { TICKET_SELECT } from '../src/tickets.ts';
const pool = new pg.Pool({ connectionString: process.env.BENCH_DATABASE_URL ?? 'postgres://postgres@localhost:5432/relay_bench', max: 10 });
const org = '00000000-0000-0000-0000-000000000001';
const proj = (await pool.query('select id from projects order by key limit 1')).rows[0].id;
const user = (await pool.query('select id from users limit 1')).rows[0].id;

async function timeit(name: string, run: () => Promise<unknown>, n = 30) {
  await run(); const ts: number[] = [];
  for (let i = 0; i < n; i++) { const t = performance.now(); await run(); ts.push(performance.now() - t); }
  ts.sort((a, b) => a - b);
  console.log(name.padEnd(52), 'p50', ts[n >> 1].toFixed(1).padStart(6), 'ms   p95', ts[Math.floor(n * 0.95)].toFixed(1).padStart(6), 'ms');
}
function search(q: string, extra = '') {
  const c = compile(q, { userId: user, paramOffset: 1 });
  const sql = `${TICKET_SELECT} where t.org_id = $1 and t.deleted_at is null ${c.where.map((w) => 'and ' + w).join(' ')} ${extra} order by ${/order:/.test(q) ? c.orderBy + ', t.id' : 't.created_at desc, t.id desc'} limit 51`;
  return () => pool.query(sql, [org, ...c.params]);
}
await timeit('org list, newest 50 (keyset page 1)', search(''));
await timeit('keyset page 2', search('', `and (t.created_at, t.id) < (now() - interval '3 days', '${'f'.repeat(8)}-ffff-ffff-ffff-ffffffffffff')`));
await timeit('RQL: priority:urgent is:open label:api', search('priority:urgent is:open label:api'));
await timeit('RQL: full-text "login timeout"', search('login timeout'));
await timeit('RQL: assignee:me type:bug created>7d', search('assignee:me type:bug created>7d'));
await timeit('RQL: key:P1-12345', search('key:P1-12345'));
await timeit('board: 1 project, 2000 cards by rank', () => pool.query(`${TICKET_SELECT} where t.project_id = $1 and t.deleted_at is null and t.type <> 'epic' order by t.rank limit 2000`, [proj]), 10);
await timeit('dashboard totals (300k rows, org-wide aggregate)', () => pool.query(`select count(*) filter (where s.category <> 'done') open, count(*) filter (where t.created_at > now() - interval '30 days') created, count(*) filter (where t.sla_breached) b from tickets t join statuses s on s.id=t.status_id where t.org_id=$1 and t.deleted_at is null`, [org]), 10);
// concurrent create throughput (row-lock on project counter => per-project serialization)
const t0 = performance.now(); let n = 0;
await Promise.all(Array.from({ length: 8 }, async (_, w) => { const p = (await pool.query('select id from projects order by key offset $1 limit 1', [w])).rows[0].id;
  for (let i = 0; i < 100; i++) { const c = await pool.connect(); try { await c.query('begin'); const r = await c.query('update projects set issue_seq=issue_seq+1 where id=$1 returning issue_seq', [p]);
    await c.query(`insert into tickets (org_id,project_id,number,title,status_id,reporter_id,rank) select org_id,id,$2::int,'bench',(select id from statuses where project_id=$1 limit 1),$3,$2::double precision from projects where id=$1`, [p, r.rows[0].issue_seq, user]); await c.query('commit'); n++; } finally { c.release(); } } }));
console.log(`create txns: ${n} in ${(performance.now() - t0).toFixed(0)}ms across 8 projects = ${(n / ((performance.now() - t0) / 1000)).toFixed(0)} tickets/s (ticket+counter, no outbox)`);
await pool.end();
