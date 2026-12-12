import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { NavLink, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, type Project, type Status, type Ticket } from '../api';
import { useData, useLiveReload, useSession } from '../store';
import { Avatar, Button, EmptyState, PriorityIcon, Spinner, StatusDot, TypeIcon, timeAgo, useToast } from '../ui';
import { projectColor } from './Shell';

type Column = Status & { tickets: Ticket[] };

export function useProject(projectId: string) {
  const q = useData((signal) => (projectId ? api<Project>(`/projects/${projectId}`, { signal }) : Promise.resolve(undefined)), [projectId]);
  return q;
}

export function ProjectHeader({ project, children }: { project?: Project; children?: React.ReactNode }) {
  const { orgId } = useParams();
  if (!project) return <div className="page-header" style={{ padding: '20px 24px 0' }}><div className="skeleton" style={{ height: 28, width: 240 }} /></div>;
  const base = `/o/${orgId}/p/${project.id}`;
  return (
    <>
      <div className="page-header" style={{ padding: '20px 24px 12px', background: 'var(--color-surface)' }}>
        <span className="project-chip" style={{ background: projectColor(project.key), width: 28, height: 28, fontSize: 11, borderRadius: 7 }}>{project.key.slice(0, 2)}</span>
        <div style={{ marginRight: 'auto' }}>
          <h1>{project.name}</h1>
          <div className="subtle" style={{ fontSize: 12 }}>{project.key} · {project.kind.replace('_', ' ')}{project.description && ` · ${project.description}`}</div>
        </div>
        {children}
      </div>
      <nav className="tabs" aria-label="Project views">
        <NavLink className={({ isActive }) => `tab${isActive ? ' active' : ''}`} to={`${base}/board`}>Board</NavLink>
        <NavLink className={({ isActive }) => `tab${isActive ? ' active' : ''}`} to={`${base}/backlog`}>Backlog & sprints</NavLink>
        <NavLink className={({ isActive }) => `tab${isActive ? ' active' : ''}`} to={`${base}/dashboard`}>Insights</NavLink>
        <NavLink className={({ isActive }) => `tab${isActive ? ' active' : ''}`} to={`${base}/automations`}>Automations</NavLink>
      </nav>
    </>
  );
}

export default function Board() {
  const { projectId } = useParams() as { projectId: string; orgId: string };
  const { user } = useSession();
  const toast = useToast();
  const [, setParams] = useSearchParams();
  const project = useProject(projectId);
  const activeSprint = project.data?.sprints.find((s) => s.state === 'active');
  const [sprint, setSprint] = useState<string>('');
  const [filter, setFilter] = useState('');
  const [applied, setApplied] = useState('');
  const [mine, setMine] = useState(false);
  useEffect(() => { if (project.data) setSprint(activeSprint?.id ?? ''); }, [project.data?.id]); // eslint-disable-line

  const q = [applied, mine ? 'assignee:me' : ''].filter(Boolean).join(' ');
  const board = useData((signal) => api<{ columns: Column[] }>(`/projects/${projectId}/board?sprintId=${sprint}&q=${encodeURIComponent(q)}`, { signal }), [projectId, sprint, q]);
  useLiveReload(board.reload, (topic, payload) => topic.startsWith('ticket.') && (payload?.ticket?.project_id === projectId || payload?.projectId === projectId));

  const [drag, setDrag] = useState<{ id: string; from: string } | null>(null);
  const [over, setOver] = useState<{ col: string; index: number } | null>(null);
  const [quickAdd, setQuickAdd] = useState<string | null>(null);

  const onDrop = async (col: Column) => {
    if (!drag || !board.data || !over) return;
    const prev = board.data;
    const moving = prev.columns.flatMap((c) => c.tickets).find((t) => t.id === drag.id)!;
    const target = col.tickets.filter((t) => t.id !== drag.id);
    const idx = Math.min(over.index, target.length);
    const after = target[idx - 1];  // card visually above
    const before = target[idx];     // card visually below
    // Optimistic update
    const next = prev.columns.map((c) => {
      const without = c.tickets.filter((t) => t.id !== drag.id);
      if (c.id !== col.id) return { ...c, tickets: without };
      const arr = [...without];
      arr.splice(idx, 0, { ...moving, status_id: col.id, status_name: col.name, status_category: col.category });
      return { ...c, tickets: arr };
    });
    board.setData({ columns: next });
    setDrag(null); setOver(null);
    try {
      await api(`/tickets/${moving.id}/move`, { method: 'POST', body: { statusId: col.id, afterId: after?.id, beforeId: before?.id } });
      if (col.wip_limit && target.length + 1 > col.wip_limit) toast(`WIP limit exceeded in "${col.name}" (${target.length + 1}/${col.wip_limit})`, 'error');
    } catch (e) {
      board.setData(prev); // rollback
      toast(`Couldn't move ${moving.key}: ${(e as ApiError).message}`, 'error');
    }
  };

  const onDragOverCol = (e: DragEvent, col: Column) => {
    e.preventDefault();
    const cards = [...(e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[data-card]')].filter((c) => c.dataset.card !== drag?.id);
    let index = cards.length;
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) { index = i; break; }
    }
    if (over?.col !== col.id || over.index !== index) setOver({ col: col.id, index });
  };

  const total = useMemo(() => board.data?.columns.reduce((a, c) => a + c.tickets.length, 0) ?? 0, [board.data]);
  const points = useMemo(() => board.data?.columns.flatMap((c) => c.tickets).reduce((a, t) => a + (t.story_points ?? 0), 0) ?? 0, [board.data]);

  return (
    <div>
      <ProjectHeader project={project.data}>
        {project.data?.kind === 'software' && (
          <select className="select select-sm" style={{ width: 'auto' }} value={sprint} onChange={(e) => setSprint(e.target.value)} aria-label="Sprint">
            <option value="">All issues</option>
            {project.data.sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' · active' : ''}</option>)}
            <option value="backlog">Backlog only</option>
          </select>
        )}
        <form onSubmit={(e) => { e.preventDefault(); setApplied(filter); }} className="row">
          <input className="input input-sm" style={{ width: 280 }} placeholder="Filter with RQL, e.g. priority:urgent label:api" value={filter}
            onChange={(e) => setFilter(e.target.value)} aria-label="Filter board" />
        </form>
        <Button size="sm" variant={mine ? 'primary' : 'default'} onClick={() => setMine(!mine)} aria-pressed={mine}>Only mine</Button>
      </ProjectHeader>
      {activeSprint && sprint === activeSprint.id && (
        <div className="row subtle" style={{ padding: '10px 24px 0', fontSize: 12 }}>
          <strong style={{ color: 'var(--color-text)' }}>{activeSprint.name}</strong>
          {activeSprint.goal && <span>· {activeSprint.goal}</span>}
          {activeSprint.ends_at && <span>· ends {timeAgo(activeSprint.ends_at)}</span>}
          <span>· {total} issues · {points} pts</span>
        </div>
      )}
      {board.error && <EmptyState title="Couldn't load board">{board.error.message}</EmptyState>}
      {board.loading && !board.data ? <div className="empty"><Spinner /></div> : (
        <div className="board" role="list" aria-label="Board columns">
          {board.data?.columns.map((col) => {
            const wip = col.wip_limit && col.tickets.length > col.wip_limit ? 'exceeded' : undefined;
            return (
              <section key={col.id} className="column" role="listitem" aria-label={`${col.name}, ${col.tickets.length} tickets`}
                data-over={over?.col === col.id} data-wip={wip}
                onDragOver={(e) => onDragOverCol(e, col)} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
                onDrop={(e) => { e.preventDefault(); onDrop(col); }}>
                <header className="column-head">
                  <StatusDot cat={col.category} /> {col.name}
                  <span className="count">{col.tickets.length}{col.wip_limit ? ` / ${col.wip_limit}` : ''}</span>
                  <div className="grow" />
                  <Button size="sm" variant="ghost" icon aria-label={`Add ticket to ${col.name}`} onClick={() => setQuickAdd(col.id)} style={{ width: 22, height: 22 }}>+</Button>
                </header>
                <div className="column-body">
                  {col.tickets.filter((t) => t.id !== drag?.id || over?.col !== col.id).map((t, i) => (
                    <div key={t.id} style={{ display: 'contents' }}>
                      {over?.col === col.id && over.index === i && <div className="drop-indicator" />}
                      <article className="tcard" draggable data-card={t.id} data-dragging={drag?.id === t.id} data-breached={t.sla_breached && t.status_category !== 'done'}
                        tabIndex={0} aria-label={`${t.key} ${t.title}`}
                        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDrag({ id: t.id, from: col.id }); }}
                        onDragEnd={() => { setDrag(null); setOver(null); }}
                        onClick={() => setParams((p) => { p.set('ticket', t.id); return p; })}
                        onKeyDown={(e) => e.key === 'Enter' && setParams((p) => { p.set('ticket', t.id); return p; })}>
                        <div className="tcard-title">{t.title}</div>
                        <div className="row wrap" style={{ gap: 4 }}>
                          {t.labels.slice(0, 3).map((l) => <span key={l} className="badge">{l}</span>)}
                          {t.sla_breached && t.status_category !== 'done' && <span className="badge badge-danger">SLA</span>}
                          {t.due_at && t.status_category !== 'done' && new Date(t.due_at) < new Date() && <span className="badge badge-warning">Overdue</span>}
                        </div>
                        <div className="tcard-meta">
                          <TypeIcon t={t.type} /><span className="mono">{t.key}</span>
                          <PriorityIcon p={t.priority} />
                          <div className="grow" />
                          {t.story_points != null && <span className="badge">{t.story_points}</span>}
                          <Avatar name={t.assignee_name} />
                        </div>
                      </article>
                    </div>
                  ))}
                  {over?.col === col.id && over.index >= col.tickets.filter((t) => t.id !== drag?.id).length && <div className="drop-indicator" />}
                  {!col.tickets.length && over?.col !== col.id && <div className="subtle" style={{ fontSize: 12, textAlign: 'center', padding: 16 }}>Drop tickets here</div>}
                </div>
                {quickAdd === col.id && (
                  <QuickAdd projectId={projectId} statusId={col.id} sprintId={sprint && sprint !== 'backlog' ? sprint : null} assignee={mine ? user?.id : undefined}
                    onDone={() => { setQuickAdd(null); board.reload(true); }} />
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}

function QuickAdd({ projectId, statusId, sprintId, assignee, onDone }: { projectId: string; statusId: string; sprintId: string | null; assignee?: string; onDone: () => void }) {
  const [title, setTitle] = useState('');
  const toast = useToast();
  const submit = async () => {
    if (!title.trim()) return onDone();
    try {
      await api(`/projects/${projectId}/tickets`, { method: 'POST', idempotent: true, body: { title, statusId, sprintId: sprintId ?? undefined, assigneeId: assignee } });
      onDone();
    } catch (e) { toast((e as ApiError).message, 'error'); }
  };
  return (
    <div className="quick-add">
      <input className="input input-sm" autoFocus placeholder="What needs to be done? ↵" value={title} onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') onDone(); }} onBlur={submit} aria-label="New ticket title" />
    </div>
  );
}
