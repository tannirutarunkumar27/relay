import { useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, type Category, type Priority } from '../api';
import { useData, useLiveReload } from '../store';
import { Button, EmptyState, PriorityIcon, Spinner, StatusDot, timeAgo } from '../ui';
import { ProjectHeader, useProject } from './Board';

interface Dash {
  totals: { open: number; in_progress: number; created: number; resolved: number; breached: number; overdue: number; unassigned: number };
  trend: { day: string; created: number; resolved: number }[];
  byStatus: { name: string; category: Category; count: number }[];
  byPriority: { priority: Priority; count: number }[];
  byType: { type: string; count: number }[];
  workload: { name: string; open: number; points: number; hot: number }[];
  cycle: { p50_hours: number | null; p90_hours: number | null; sla_met_pct: number | null };
  sprint: { name: string; ends_at: string; total_points: number; done_points: number; total: number; done: number } | null;
  recent: { action: string; created_at: string; actor: string; key: string; title: string; ticket_id: string }[];
  generatedAt: string;
}

const fmtHours = (h: number | null) => (h == null ? '—' : h < 48 ? `${h}h` : `${Math.round(h / 24)}d`);

export default function Dashboard() {
  const { orgId, projectId } = useParams() as { orgId: string; projectId?: string };
  const [days, setDays] = useState(30);
  const project = useProject(projectId ?? '');
  const dash = useData((signal) => api<Dash>(`/orgs/${orgId}/dashboard?days=${days}${projectId ? `&projectId=${projectId}` : ''}`, { signal }), [orgId, projectId, days]);
  useLiveReload(dash.reload, (t) => t.startsWith('ticket.'));
  const d = dash.data;
  const [, setParams] = useSearchParams();

  const range = (
    <div className="row" role="group" aria-label="Time range">
      {[7, 30, 90].map((n) => <Button key={n} size="sm" variant={days === n ? 'primary' : 'default'} aria-pressed={days === n} onClick={() => setDays(n)}>{n}d</Button>)}
    </div>
  );

  return (
    <div>
      {projectId ? <ProjectHeader project={project.data}>{range}</ProjectHeader> : (
        <div className="page-header" style={{ padding: '20px 24px 0' }}><h1>Dashboard</h1>{range}</div>
      )}
      <div className="page">
        {dash.error && <EmptyState title="Couldn't load dashboard">{dash.error.message}</EmptyState>}
        {!d ? <div className="empty"><Spinner /></div> : (
          <>
            <div className="kpis">
              <Kpi label="Open" value={d.totals.open} sub={`${d.totals.in_progress} in progress`} />
              <Kpi label={`Created · ${days}d`} value={d.totals.created} sub={`${d.totals.resolved} resolved`} />
              <Kpi label="Net flow" value={d.totals.created - d.totals.resolved} sub={d.totals.created > d.totals.resolved ? 'backlog growing' : 'backlog shrinking'} signed />
              <Kpi label="SLA met" value={d.cycle.sla_met_pct == null ? '—' : `${d.cycle.sla_met_pct}%`} sub={`${d.totals.breached} open breaches`} tone={d.cycle.sla_met_pct != null && d.cycle.sla_met_pct < 90 ? 'danger' : undefined} />
              <Kpi label="Cycle time p50" value={fmtHours(d.cycle.p50_hours)} sub={`p90 ${fmtHours(d.cycle.p90_hours)}`} />
              <Kpi label="Overdue" value={d.totals.overdue} sub={`${d.totals.unassigned} unassigned`} tone={d.totals.overdue ? 'warning' : undefined} />
            </div>

            <div className="grid-2">
              <div className="card card-pad">
                <TrendChart data={d.trend} />
              </div>
              <div className="card card-pad">
                <div className="card-title">Open by priority</div>
                <HBars rows={d.byPriority.map((p) => ({ key: p.priority, label: <PriorityIcon p={p.priority} label />, value: p.count, color: `var(--color-priority-${p.priority})` }))} />
                <div className="card-title" style={{ marginTop: 20 }}>By status</div>
                <HBars rows={d.byStatus.map((s) => ({ key: `${s.category}:${s.name}`, label: <span className="row"><StatusDot cat={s.category} />{s.name}</span>, value: s.count, color: `var(--color-status-${s.category})` }))} />
              </div>
            </div>

            <div className="grid-3">
              <div className="card card-pad" style={{ gridColumn: 'span 2' }}>
                <div className="card-title">Workload (open)</div>
                <table className="table">
                  <thead><tr><th>Assignee</th><th style={{ width: '40%' }}>Open tickets</th><th>Points</th><th>Urgent/high</th></tr></thead>
                  <tbody>
                    {d.workload.map((w) => {
                      const max = Math.max(...d.workload.map((x) => x.open), 1);
                      return (
                        <tr key={w.name} style={{ cursor: 'default' }}>
                          <td>{w.name}</td>
                          <td><div className="row"><div className="hbar-track grow" title={`${w.name}: ${w.open} open`}><div className="hbar-fill" style={{ width: `${(100 * w.open) / max}%`, background: 'var(--color-accent)' }} /></div><span style={{ width: 24, textAlign: 'right' }}>{w.open}</span></div></td>
                          <td>{w.points}</td>
                          <td>{w.hot ? <span className="badge badge-danger">{w.hot}</span> : <span className="subtle">0</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="col" style={{ gap: 12 }}>
                {d.sprint && (
                  <div className="card card-pad">
                    <div className="card-title">{d.sprint.name}<span className="subtle">ends {timeAgo(d.sprint.ends_at)}</span></div>
                    <div className="kpi-value" style={{ marginTop: 0 }}>{d.sprint.total_points ? Math.round((100 * d.sprint.done_points) / d.sprint.total_points) : 0}%</div>
                    <div className="progress" style={{ margin: '8px 0' }} role="progressbar" aria-valuenow={d.sprint.done_points} aria-valuemax={d.sprint.total_points}>
                      <div style={{ width: `${d.sprint.total_points ? (100 * d.sprint.done_points) / d.sprint.total_points : 0}%` }} />
                    </div>
                    <div className="kpi-sub">{d.sprint.done_points}/{d.sprint.total_points} points · {d.sprint.done}/{d.sprint.total} issues</div>
                  </div>
                )}
                <div className="card card-pad">
                  <div className="card-title">By type</div>
                  <HBars rows={d.byType.map((t) => ({ key: t.type, label: <span style={{ textTransform: 'capitalize' }}>{t.type}</span>, value: t.count, color: `var(--color-type-${t.type})` }))} />
                </div>
              </div>
            </div>

            <div className="card card-pad">
              <div className="card-title">Recent activity <span className="subtle">updated {timeAgo(d.generatedAt)}</span></div>
              <div className="col" style={{ gap: 4 }}>
                {d.recent.map((r, i) => (
                  <button key={i} className="menu-item" onClick={() => setParams((p) => { p.set('ticket', r.ticket_id); return p; })}>
                    <strong>{r.actor}</strong><span className="subtle">{r.action}</span><span className="mono subtle">{r.key}</span>
                    <span className="grow truncate">{r.title}</span><span className="subtle" style={{ fontSize: 11 }}>{timeAgo(r.created_at)}</span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone, signed }: { label: string; value: number | string; sub?: string; tone?: 'danger' | 'warning'; signed?: boolean }) {
  const shown = signed && typeof value === 'number' && value > 0 ? `+${value}` : value;
  return (
    <div className="card kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" style={tone ? { color: `var(--color-${tone})` } : undefined}>{shown}</div>
      {sub && <div className="kpi-sub">{tone && '● '}{sub}</div>}
    </div>
  );
}

function HBars({ rows }: { rows: { key: string; label: React.ReactNode; value: number; color: string }[] }) {
  const max = Math.max(...rows.map((r) => r.value), 1);
  if (!rows.length) return <div className="subtle">No data</div>;
  return (
    <div>
      {rows.map((r) => (
        <div key={r.key} className="hbar" title={`${r.key}: ${r.value}`}>
          <span className="truncate">{r.label}</span>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(100 * r.value) / max}%`, background: r.color }} /></div>
          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{r.value}</span>
        </div>
      ))}
    </div>
  );
}

/** Created vs resolved per day. Two validated series (indigo/green), 2px lines, crosshair tooltip, table fallback. */
function TrendChart({ data }: { data: Dash['trend'] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const svgRef = useRef<SVGSVGElement>(null);
  const W = 640, H = 300, pad = { l: 30, r: 64, t: 12, b: 22 };
  const max = Math.max(4, ...data.flatMap((d) => [d.created, d.resolved]));
  const step = Math.ceil(max / 4);
  const yMax = step * 4;
  const x = (i: number) => pad.l + (i * (W - pad.l - pad.r)) / Math.max(1, data.length - 1);
  const y = (v: number) => H - pad.b - (v * (H - pad.t - pad.b)) / yMax;
  const path = (k: 'created' | 'resolved') => data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join('');
  const totals = useMemo(() => ({ c: data.reduce((a, d) => a + d.created, 0), r: data.reduce((a, d) => a + d.resolved, 0) }), [data]);
  const fmt = (s: string) => new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  const onMove = (e: React.MouseEvent) => {
    const r = svgRef.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const i = Math.round(((px - pad.l) / (W - pad.l - pad.r)) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const last = data.length - 1;

  return (
    <div>
      <div className="card-title">
        <span>Created vs resolved</span>
        <span className="row">
          <span className="legend"><span><i style={{ background: 'var(--chart-created)' }} />Created ({totals.c})</span><span><i style={{ background: 'var(--chart-resolved)' }} />Resolved ({totals.r})</span></span>
          <Button size="sm" variant="ghost" onClick={() => setAsTable(!asTable)} aria-pressed={asTable}>{asTable ? 'Chart' : 'Table'}</Button>
        </span>
      </div>
      {asTable ? (
        <div style={{ maxHeight: 300, overflow: 'auto' }}>
          <table className="table"><thead><tr><th>Day</th><th>Created</th><th>Resolved</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.day} style={{ cursor: 'default' }}><td>{fmt(d.day)}</td><td>{d.created}</td><td>{d.resolved}</td></tr>)}</tbody></table>
        </div>
      ) : (
        <div style={{ position: 'relative' }}>
          <svg ref={svgRef} className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img"
            aria-label={`Created vs resolved per day: ${totals.c} created, ${totals.r} resolved`} onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
            {[0, 1, 2, 3, 4].map((g) => (
              <g key={g}>
                <line className="gridline" x1={pad.l} x2={W - pad.r} y1={y(g * step)} y2={y(g * step)} strokeWidth={1} />
                <text x={pad.l - 6} y={y(g * step) + 3} textAnchor="end">{g * step}</text>
              </g>
            ))}
            {data.map((d, i) => (i % Math.ceil(data.length / 6) === 0 || i === last) && <text key={d.day} x={x(i)} y={H - 6} textAnchor="middle">{fmt(d.day)}</text>)}
            <path d={path('created')} fill="none" stroke="var(--chart-created)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            <path d={path('resolved')} fill="none" stroke="var(--chart-resolved)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {/* direct end labels: the higher line's label sits above, the lower one's below, so they never collide */}
            {(() => {
              const c = y(data[last]?.created ?? 0), r = y(data[last]?.resolved ?? 0);
              const close = Math.abs(c - r) < 14;
              const cDy = close ? (c <= r ? -2 : 12) : 3, rDy = close ? (r < c ? -2 : 12) : 3;
              return (<>
                <text x={x(last) + 8} y={c + cDy} style={{ fill: 'var(--color-text-muted)' }}>Created</text>
                <text x={x(last) + 8} y={r + rDy} style={{ fill: 'var(--color-text-muted)' }}>Resolved</text>
              </>);
            })()}
            {hover != null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={H - pad.b} stroke="var(--color-border-strong)" strokeWidth={1} />
                <circle cx={x(hover)} cy={y(data[hover].created)} r={4.5} fill="var(--chart-created)" stroke="var(--color-surface)" strokeWidth={2} />
                <circle cx={x(hover)} cy={y(data[hover].resolved)} r={4.5} fill="var(--chart-resolved)" stroke="var(--color-surface)" strokeWidth={2} />
              </g>
            )}
          </svg>
          {hover != null && (
            <div className="menu" style={{ position: 'absolute', top: 0, left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? '-110%' : '10%'})`, minWidth: 140, padding: 10, pointerEvents: 'none', fontSize: 12 }}>
              <strong>{fmt(data[hover].day)}</strong>
              <div className="row"><i style={{ width: 10, height: 3, background: 'var(--chart-created)', display: 'inline-block' }} /> Created <span className="grow" /> {data[hover].created}</div>
              <div className="row"><i style={{ width: 10, height: 3, background: 'var(--chart-resolved)', display: 'inline-block' }} /> Resolved <span className="grow" /> {data[hover].resolved}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
