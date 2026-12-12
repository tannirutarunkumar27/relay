import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, type Priority, type Project, type Ticket, type TicketType } from '../api';
import { realtime } from '../realtime';
import { useData, useLiveReload, useMembers, useSession, useTheme } from '../store';
import { Avatar, Button, Kbd, Modal, PriorityIcon, StatusDot, TypeIcon, timeAgo, useClickOutside, useToast } from '../ui';
import TicketDrawer from './TicketDrawer';

const CHIP_COLORS = ['#5b5bd6', '#30a46c', '#f76b15', '#0090ff', '#8e4ec6', '#e5484d', '#12a594'];
export const projectColor = (key: string) => CHIP_COLORS[[...key].reduce((a, c) => a + c.charCodeAt(0), 0) % CHIP_COLORS.length];

export function useProjects(orgId: string) {
  const q = useData((signal) => api<Project[]>(`/orgs/${orgId}/projects`, { signal }), [orgId]);
  useLiveReload(q.reload, (t) => t.startsWith('ticket.'));
  return q;
}

export default function Shell({ children }: { children: ReactNode }) {
  const { orgId } = useParams() as { orgId: string };
  const { orgs, user, logout } = useSession();
  const org = orgs.find((o) => o.id === orgId)!;
  const projects = useProjects(orgId);
  const [theme, toggleTheme] = useTheme();
  const [palette, setPalette] = useState(false);
  const [newTicket, setNewTicket] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const [live, setLive] = useState(false);
  const [params, setParams] = useSearchParams();
  const loc = useLocation();
  const activeProject = /\/p\/([^/]+)/.exec(loc.pathname)?.[1];
  const ticketId = params.get('ticket');

  useEffect(() => realtime.onStatus(setLive), []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName) || (e.target as HTMLElement).isContentEditable;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); }
      else if (!typing && e.key === 'c' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); setNewTicket(true); }
      else if (!typing && e.key === '/') { e.preventDefault(); setPalette(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const closeTicket = useCallback(() => { params.delete('ticket'); setParams(params, { replace: true }); }, [params, setParams]);

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Primary">
        <div className="brand"><span className="brand-mark">R</span><span className="truncate">{org?.name}</span></div>
        <Button variant="primary" onClick={() => setNewTicket(true)} style={{ justifyContent: 'space-between' }}>
          New ticket <Kbd>C</Kbd>
        </Button>
        <div style={{ height: 8 }} />
        <NavLink end className="nav-link" to={`/o/${orgId}/dashboard`}>◫ Dashboard</NavLink>
        <NavLink className={() => `nav-link${loc.pathname.endsWith('/search') && params.get('q')?.startsWith('assignee:me') ? ' active' : ''}`}
          to={`/o/${orgId}/search?q=${encodeURIComponent('assignee:me is:open order:-priority')}`}>◎ My open work</NavLink>
        <NavLink className={() => `nav-link${loc.pathname.endsWith('/search') && !params.get('q')?.startsWith('assignee:me') ? ' active' : ''}`}
          to={`/o/${orgId}/search`}>⌕ Search & filters</NavLink>

        <div className="nav-section">Projects
          <Button variant="ghost" size="sm" icon aria-label="New project" onClick={() => setNewProject(true)} style={{ width: 22, height: 22 }}>+</Button>
        </div>
        {projects.data?.map((p) => (
          <div key={p.id}>
            <NavLink className="nav-link" to={`/o/${orgId}/p/${p.id}/board`}>
              <span className="project-chip" style={{ background: projectColor(p.key) }}>{p.key.slice(0, 2)}</span>
              <span className="grow truncate">{p.name}</span>
              <span className="subtle" style={{ fontSize: 11 }}>{p.open_count}</span>
            </NavLink>
            {activeProject === p.id && (
              <>
                <NavLink className="nav-link nav-sub" to={`/o/${orgId}/p/${p.id}/board`}>Board</NavLink>
                <NavLink className="nav-link nav-sub" to={`/o/${orgId}/p/${p.id}/backlog`}>Backlog & sprints</NavLink>
                <NavLink className="nav-link nav-sub" to={`/o/${orgId}/p/${p.id}/dashboard`}>Insights</NavLink>
                <NavLink className="nav-link nav-sub" to={`/o/${orgId}/p/${p.id}/automations`}>Automations</NavLink>
              </>
            )}
          </div>
        ))}
        <div className="grow" />
        <div className="row" style={{ padding: 8, borderTop: '1px solid var(--color-border)', marginTop: 8 }}>
          <Avatar name={user?.name} />
          <span className="grow truncate" style={{ fontSize: 13 }}>{user?.name}</span>
          <Button variant="ghost" size="sm" onClick={logout}>Sign out</Button>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <button className="search-trigger" onClick={() => setPalette(true)} aria-label="Search or run a command">
            ⌕ <span className="grow" style={{ textAlign: 'left' }}>Search tickets, run RQL, jump to…</span><Kbd>⌘K</Kbd>
          </button>
          <div className="grow" />
          <span className="row subtle" style={{ fontSize: 12 }} title={live ? 'Realtime connected' : 'Realtime reconnecting…'}>
            <span className="live" data-on={live} /> {live ? 'Live' : 'Offline'}
          </span>
          <Notifications orgId={orgId} />
          <Button variant="ghost" icon onClick={toggleTheme} aria-label="Toggle theme">{theme === 'dark' ? '☀' : '☾'}</Button>
        </header>
        <main className="content">{children}</main>
      </div>

      {palette && <CommandPalette orgId={orgId} projects={projects.data ?? []} onClose={() => setPalette(false)} onNewTicket={() => { setPalette(false); setNewTicket(true); }} />}
      {newTicket && <NewTicketModal orgId={orgId} projects={projects.data ?? []} defaultProject={activeProject} onClose={() => setNewTicket(false)} />}
      {newProject && <NewProjectModal orgId={orgId} onClose={() => setNewProject(false)} onCreated={() => projects.reload(true)} />}
      {ticketId && <TicketDrawer key={ticketId} ticketId={ticketId} orgId={orgId} onClose={closeTicket} />}
    </div>
  );
}

function Notifications({ orgId }: { orgId: string }) {
  const { user } = useSession();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const q = useData((signal) => api<{ items: any[]; unread: number }>('/notifications', { signal }), []);
  useLiveReload(q.reload, (topic) => topic === 'notification');
  useEffect(() => realtime.on((ev) => { if (ev.topic === 'notification' && ev.userId === user?.id) q.reload(true); }), [q, user]);
  useClickOutside(ref, () => setOpen(false));
  const markAll = async () => { await api('/notifications/read', { method: 'POST', body: {} }); q.reload(true); };
  return (
    <div className="bell" ref={ref} style={{ position: 'relative' }}>
      <Button variant="ghost" icon aria-label={`Notifications (${q.data?.unread ?? 0} unread)`} onClick={() => setOpen(!open)}>🔔</Button>
      {!!q.data?.unread && <span className="count">{q.data.unread}</span>}
      {open && (
        <div className="menu" style={{ right: 0, top: 38, width: 360 }}>
          <div className="row" style={{ padding: '6px 8px' }}>
            <strong className="grow">Notifications</strong>
            <Button size="sm" variant="ghost" onClick={markAll}>Mark all read</Button>
          </div>
          {!q.data?.items.length && <div className="empty" style={{ padding: 24 }}>You're all caught up ✨</div>}
          {q.data?.items.map((n) => (
            <button key={n.id} className="menu-item" style={{ alignItems: 'flex-start', opacity: n.read_at ? 0.6 : 1 }}
              onClick={() => { setOpen(false); if (n.ticket_id) nav(`/o/${orgId}/search?ticket=${n.ticket_id}`); }}>
              <span style={{ width: 8, height: 8, borderRadius: 4, marginTop: 6, background: n.read_at ? 'transparent' : 'var(--color-accent)', flex: 'none' }} />
              <span className="grow"><div>{n.message}</div><div className="subtle" style={{ fontSize: 11 }}>{timeAgo(n.created_at)}</div></span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CommandPalette({ orgId, projects, onClose, onNewTicket }: { orgId: string; projects: Project[]; onClose: () => void; onNewTicket: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Ticket[]>([]);
  const [sel, setSel] = useState(0);
  const nav = useNavigate();

  useEffect(() => {
    if (!q.trim()) { setHits([]); return; }
    const c = new AbortController();
    const t = setTimeout(() => {
      api<{ items: Ticket[] }>(`/orgs/${orgId}/tickets?limit=6&q=${encodeURIComponent(q)}`, { signal: c.signal })
        .then((r) => setHits(r.items)).catch(() => setHits([]));
    }, 150);
    return () => { clearTimeout(t); c.abort(); };
  }, [q, orgId]);

  const items = useMemo(() => {
    const go = (path: string) => () => { nav(path); onClose(); };
    const lc = q.toLowerCase();
    const list: { label: ReactNode; hint?: string; run: () => void }[] = [];
    if (q.trim()) list.push({ label: <>Search for <strong>{q}</strong></>, hint: 'RQL', run: go(`/o/${orgId}/search?q=${encodeURIComponent(q)}`) });
    hits.forEach((t) => list.push({
      label: <span className="row"><TypeIcon t={t.type} /><span className="mono subtle">{t.key}</span><span className="truncate">{t.title}</span></span>,
      hint: t.status_name, run: go(`?ticket=${t.id}`),
    }));
    const actions = [
      { label: '＋ Create ticket', hint: 'C', run: onNewTicket },
      { label: '◫ Go to dashboard', run: go(`/o/${orgId}/dashboard`) },
      { label: '◎ My open work', run: go(`/o/${orgId}/search?q=${encodeURIComponent('assignee:me is:open order:-priority')}`) },
      { label: '⚠ SLA breaches', run: go(`/o/${orgId}/search?q=${encodeURIComponent('is:breached is:open order:sla')}`) },
      ...projects.flatMap((p) => [
        { label: `▦ ${p.name} board`, run: go(`/o/${orgId}/p/${p.id}/board`) },
        { label: `☰ ${p.name} backlog`, run: go(`/o/${orgId}/p/${p.id}/backlog`) },
      ]),
    ].filter((a) => !lc || String(a.label).toLowerCase().includes(lc));
    return [...list, ...actions];
  }, [q, hits, projects, orgId, nav, onClose, onNewTicket]);

  useEffect(() => setSel(0), [q]);
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(s + 1, items.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
    if (e.key === 'Enter') items[sel]?.run();
  };
  return (
    <Modal onClose={onClose} className="palette">
      <input className="palette-input" autoFocus placeholder='Try "login bug" or "priority:urgent is:open assignee:me"'
        value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey} aria-label="Command palette" role="combobox" aria-expanded />
      <div className="palette-list" role="listbox">
        {items.map((it, i) => (
          <button key={i} className="menu-item" role="option" aria-selected={i === sel} onMouseEnter={() => setSel(i)} onClick={it.run}>
            <span className="grow">{it.label}</span>{it.hint && <span className="subtle" style={{ fontSize: 11 }}>{it.hint}</span>}
          </button>
        ))}
      </div>
      <div className="palette-hint"><span><Kbd>↑↓</Kbd> navigate</span><span><Kbd>↵</Kbd> open</span><span><Kbd>esc</Kbd> close</span></div>
    </Modal>
  );
}

export function NewTicketModal({ orgId, projects, defaultProject, defaults, onClose, onCreated }: {
  orgId: string; projects: Project[]; defaultProject?: string; defaults?: { statusId?: string; sprintId?: string | null };
  onClose: () => void; onCreated?: (t: Ticket) => void;
}) {
  const members = useMembers(orgId);
  const toast = useToast();
  const [, setParams] = useSearchParams();
  const [projectId, setProjectId] = useState(defaultProject ?? projects[0]?.id ?? '');
  const [f, setF] = useState({ title: '', description: '', type: 'task' as TicketType, priority: 'medium' as Priority, assigneeId: '', labels: '', points: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const kind = projects.find((p) => p.id === projectId)?.kind;
  const types: TicketType[] = kind === 'service_desk' ? ['request', 'incident', 'bug', 'task'] : ['task', 'story', 'bug', 'epic', 'incident'];

  const submit = async () => {
    if (!f.title.trim()) { setErr('Title is required'); return; }
    setBusy(true);
    try {
      const t = await api<Ticket>(`/projects/${projectId}/tickets`, {
        method: 'POST', idempotent: true,
        body: {
          title: f.title, description: f.description, type: f.type, priority: f.priority,
          assigneeId: f.assigneeId || null, labels: f.labels.split(',').map((s) => s.trim()).filter(Boolean),
          storyPoints: f.points ? Number(f.points) : null, statusId: defaults?.statusId, sprintId: defaults?.sprintId ?? undefined,
        },
      });
      toast(`Created ${t.key}`);
      onCreated?.(t);
      onClose();
      setParams((p) => { p.set('ticket', t.id); return p; });
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  return (
    <Modal title="New ticket" onClose={onClose} footer={<>
      <span className="subtle grow" style={{ fontSize: 12 }}><Kbd>⌘</Kbd> <Kbd>↵</Kbd> to create</span>
      <Button variant="ghost" onClick={onClose}>Cancel</Button>
      <Button variant="primary" loading={busy} onClick={submit}>Create ticket</Button>
    </>}>
      <div className="modal-body" onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); }}>
        <div className="row">
          <select className="select select-sm" style={{ width: 'auto' }} value={projectId} onChange={(e) => setProjectId(e.target.value)} aria-label="Project">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.key} · {p.name}</option>)}
          </select>
        </div>
        <input className="input" autoFocus placeholder="Ticket title" value={f.title} onChange={set('title')} aria-label="Title" aria-invalid={!!err && !f.title} />
        <textarea className="textarea" placeholder="Add a description… (markdown supported)" value={f.description} onChange={set('description')} aria-label="Description" />
        <div className="row wrap">
          <select className="select select-sm" style={{ width: 'auto' }} value={f.type} onChange={set('type')} aria-label="Type">
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="select select-sm" style={{ width: 'auto' }} value={f.priority} onChange={set('priority')} aria-label="Priority">
            {['urgent', 'high', 'medium', 'low'].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <select className="select select-sm" style={{ width: 'auto' }} value={f.assigneeId} onChange={set('assigneeId')} aria-label="Assignee">
            <option value="">Unassigned</option>
            {members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
          <input className="input input-sm" style={{ width: 70 }} placeholder="Pts" type="number" min={0} value={f.points} onChange={set('points')} aria-label="Story points" />
          <input className="input input-sm grow" placeholder="labels, comma separated" value={f.labels} onChange={set('labels')} aria-label="Labels" />
        </div>
        {err && <div className="field-error" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

function NewProjectModal({ orgId, onClose, onCreated }: { orgId: string; onClose: () => void; onCreated: () => void }) {
  const [f, setF] = useState({ name: '', key: '', kind: 'software', description: '' });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const submit = async () => {
    setBusy(true);
    try {
      const p = await api<Project>(`/orgs/${orgId}/projects`, { method: 'POST', body: f });
      onCreated(); onClose(); nav(`/o/${orgId}/p/${p.id}/board`);
    } catch (e) {
      const ae = e as ApiError;
      setErr(ae.details?.[0] ? `${ae.details[0].path}: ${ae.details[0].message}` : ae.message);
    } finally { setBusy(false); }
  };
  return (
    <Modal title="New project" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={submit}>Create project</Button></>}>
      <div className="modal-body">
        <div className="field"><label htmlFor="pn">Name</label>
          <input id="pn" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value, key: f.key || '' })}
            onBlur={() => !f.key && setF((x) => ({ ...x, key: x.name.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase() }))} />
        </div>
        <div className="field"><label htmlFor="pk">Key</label><input id="pk" className="input mono" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value.toUpperCase() })} placeholder="ENG" /></div>
        <div className="field"><label htmlFor="pt">Template</label>
          <select id="pt" className="select" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            <option value="software">Software — Backlog → To Do → In Progress → In Review → Done</option>
            <option value="service_desk">Service desk — Open → In Progress → Waiting for Customer → Resolved (with SLAs)</option>
            <option value="business">Business — To Do → Doing → Done</option>
          </select>
        </div>
        {err && <div className="field-error" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}

export function TicketRowMeta({ t }: { t: Ticket }) {
  return <span className="row"><StatusDot cat={t.status_category} /><PriorityIcon p={t.priority} /></span>;
}
