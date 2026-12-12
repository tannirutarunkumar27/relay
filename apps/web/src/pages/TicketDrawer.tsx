import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, ApiError, type Project, type Ticket } from '../api';
import { realtime } from '../realtime';
import { useData, useSession } from '../store';
import { Avatar, Button, PriorityIcon, Spinner, StatusDot, TypeIcon, timeAgo, useToast } from '../ui';

type Detail = Ticket & {
  comments: { id: string; body: string; created_at: string; author_name: string | null }[];
  activity: { id: number; action: string; changes: any; created_at: string; actor_name: string }[];
  children: Ticket[];
  links: { kind: string; direction: string; id: string; key: string; title: string }[];
  watchers: { id: string; name: string }[];
};

const FIELD_LABEL: Record<string, string> = {
  title: 'title', description: 'description', priority: 'priority', type: 'type', assigneeId: 'assignee',
  sprintId: 'sprint', storyPoints: 'points', labels: 'labels', dueAt: 'due date', parentId: 'parent', statusId: 'status',
};

function describe(a: Detail['activity'][number]) {
  if (a.action === 'created') return 'created the ticket';
  if (a.action === 'commented') return 'commented';
  if (a.action === 'deleted') return 'deleted the ticket';
  if (a.action === 'automation') return <>ran automation <strong>{a.changes.rule}</strong></>;
  if (a.action === 'transitioned') return <>moved <strong>{a.changes.status.from}</strong> → <strong>{a.changes.status.to}</strong></>;
  const keys = Object.keys(a.changes);
  if (keys.length === 1 && a.changes.priority) return <>set priority to <strong>{a.changes.priority.to}</strong></>;
  return <>changed {keys.map((k) => FIELD_LABEL[k] ?? k).join(', ')}</>;
}

export default function TicketDrawer({ ticketId, orgId, onClose }: { ticketId: string; orgId: string; onClose: () => void }) {
  const toast = useToast();
  const { user } = useSession();
  const [, setParams] = useSearchParams();
  const t = useData((signal) => api<Detail>(`/tickets/${ticketId}`, { signal }), [ticketId]);
  const projectId = t.data?.project_id;
  const project = useData((signal) => (projectId ? api<Project>(`/projects/${projectId}`, { signal }) : Promise.resolve(undefined)), [projectId]);
  const [conflict, setConflict] = useState<Record<string, unknown> | null>(null);
  const [editingDesc, setEditingDesc] = useState(false);
  const [desc, setDesc] = useState('');
  const [title, setTitle] = useState('');
  const [comment, setComment] = useState('');
  const [posting, setPosting] = useState(false);
  const [linkKey, setLinkKey] = useState('');

  useEffect(() => { if (t.data) { setTitle(t.data.title); if (!editingDesc) setDesc(t.data.description); } }, [t.data]); // eslint-disable-line

  // Live: refresh when someone else changes this ticket.
  useEffect(() => realtime.on((ev) => {
    const tid = ev.payload?.ticket?.id ?? ev.payload?.ticketId;
    if (tid !== ticketId) return;
    if (ev.payload?.actor?.id !== user?.id && ev.topic === 'ticket.updated') toast(`${ev.payload.ticket.key} was updated by someone else`);
    t.reload(true);
  }), [ticketId, user, t, toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const save = useCallback(async (patch: Record<string, unknown>, force = false) => {
    if (!t.data) return;
    const prev = t.data;
    t.setData({ ...prev, ...toLocal(patch) } as Detail); // optimistic
    try {
      const version = force ? (await api<Ticket>(`/tickets/${ticketId}`)).version : prev.version;
      const updated = await api<Ticket>(`/tickets/${ticketId}`, { method: 'PATCH', body: { ...patch, version } });
      t.setData((d) => (d ? { ...d, ...updated } : d));
      setConflict(null);
      t.reload(true);
    } catch (e) {
      t.setData(prev);
      if ((e as ApiError).status === 409) setConflict(patch);
      else toast((e as ApiError).message, 'error');
    }
  }, [t, ticketId, toast]);

  const postComment = async () => {
    if (!comment.trim()) return;
    setPosting(true);
    try {
      await api(`/tickets/${ticketId}/comments`, { method: 'POST', idempotent: true, body: { body: comment } });
      setComment(''); t.reload(true);
    } catch (e) { toast((e as ApiError).message, 'error'); } finally { setPosting(false); }
  };

  const addLink = async (kind: string) => {
    try {
      await api(`/tickets/${ticketId}/links`, { method: 'POST', body: { toKey: linkKey.trim().toUpperCase(), kind } });
      setLinkKey(''); t.reload(true);
    } catch (e) { toast((e as ApiError).message, 'error'); }
  };

  const remove = async () => {
    if (!confirm(`Delete ${t.data?.key}? This can be restored by an admin.`)) return;
    await api(`/tickets/${ticketId}`, { method: 'DELETE' });
    toast(`Deleted ${t.data?.key}`); onClose();
  };

  const d = t.data;
  const p = project.data;
  const slaLeft = d?.sla_due_at && !d.resolved_at ? new Date(d.sla_due_at).getTime() - Date.now() : null;

  return (
    <>
      <div className="drawer-scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={d ? `${d.key} ${d.title}` : 'Ticket'}>
        <div className="drawer-head">
          {d && <TypeIcon t={d.type} />}
          <span className="mono muted">{d?.key}</span>
          <div className="grow" />
          <Button size="sm" variant="ghost" onClick={() => { navigator.clipboard?.writeText(location.origin + location.pathname + `?ticket=${ticketId}`); toast('Link copied'); }}>Copy link</Button>
          <Button size="sm" variant="ghost" onClick={remove} aria-label="Delete ticket">🗑</Button>
          <Button size="sm" variant="ghost" icon onClick={onClose} aria-label="Close">✕</Button>
        </div>
        {!d ? <div className="empty">{t.error ? t.error.message : <Spinner />}</div> : (
          <div className="drawer-body">
            <div className="drawer-main">
              {conflict && (
                <div className="conflict" role="alert">
                  <span className="grow">Someone else changed this ticket while you were editing.</span>
                  <Button size="sm" onClick={() => { setConflict(null); t.reload(); }}>Load latest</Button>
                  <Button size="sm" variant="primary" onClick={() => save(conflict, true)}>Overwrite</Button>
                </div>
              )}
              <input className="title-input" value={title} aria-label="Title" onChange={(e) => setTitle(e.target.value)}
                onBlur={() => title.trim() && title !== d.title && save({ title })} onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()} />
              <section>
                <div className="prop-label">Description</div>
                {editingDesc ? (
                  <div className="col">
                    <textarea className="textarea" autoFocus rows={8} value={desc} onChange={(e) => setDesc(e.target.value)} aria-label="Description" />
                    <div className="row"><Button size="sm" variant="primary" onClick={() => { setEditingDesc(false); if (desc !== d.description) save({ description: desc }); }}>Save</Button>
                      <Button size="sm" variant="ghost" onClick={() => { setEditingDesc(false); setDesc(d.description); }}>Cancel</Button></div>
                  </div>
                ) : (
                  <div className="desc" role="button" tabIndex={0} onClick={() => setEditingDesc(true)} onKeyDown={(e) => e.key === 'Enter' && setEditingDesc(true)}>
                    {d.description || <span className="subtle">Add a description…</span>}
                  </div>
                )}
              </section>

              {(d.children.length > 0 || d.type === 'epic') && (
                <section>
                  <div className="prop-label">Child issues · {d.children.filter((c) => c.status_category === 'done').length}/{d.children.length} done</div>
                  {d.children.length > 0 && <div className="progress" style={{ margin: '6px 0 8px' }}><div style={{ width: `${100 * d.children.filter((c) => c.status_category === 'done').length / d.children.length}%` }} /></div>}
                  {d.children.map((c) => (
                    <button key={c.id} className="menu-item" onClick={() => setParams((sp) => { sp.set('ticket', c.id); return sp; })}>
                      <StatusDot cat={c.status_category} /><span className="mono subtle">{c.key}</span><span className="grow truncate">{c.title}</span><Avatar name={c.assignee_name} />
                    </button>
                  ))}
                </section>
              )}

              <section>
                <div className="prop-label">Links</div>
                {d.links.map((l) => (
                  <button key={l.id + l.kind + l.direction} className="menu-item" onClick={() => setParams((sp) => { sp.set('ticket', l.id); return sp; })}>
                    <span className="subtle" style={{ width: 90 }}>{l.direction === 'outward' ? l.kind : l.kind === 'blocks' ? 'blocked by' : l.kind}</span>
                    <span className="mono subtle">{l.key}</span><span className="truncate">{l.title}</span>
                  </button>
                ))}
                <div className="row" style={{ marginTop: 6 }}>
                  <input className="input input-sm" style={{ width: 130 }} placeholder="ENG-12" value={linkKey} onChange={(e) => setLinkKey(e.target.value)} aria-label="Ticket key to link" />
                  {['blocks', 'relates', 'duplicates'].map((k) => <Button key={k} size="sm" disabled={!linkKey} onClick={() => addLink(k)}>{k}</Button>)}
                </div>
              </section>

              <section className="timeline">
                <div className="prop-label">Activity</div>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <Avatar name={user?.name} />
                  <div className="col grow">
                    <textarea className="textarea" style={{ minHeight: 64 }} placeholder="Leave a comment… use @email to mention" value={comment}
                      onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) postComment(); }} aria-label="Comment" />
                    <div><Button size="sm" variant="primary" loading={posting} disabled={!comment.trim()} onClick={postComment}>Comment</Button></div>
                  </div>
                </div>
                {merge(d).map((item) => item.kind === 'comment' ? (
                  <div key={`c${item.id}`} className="timeline-item">
                    <Avatar name={item.author_name ?? 'Automation'} />
                    <div className="comment"><div className="subtle" style={{ fontSize: 11, marginBottom: 4 }}><strong style={{ color: 'var(--color-text)' }}>{item.author_name ?? 'Automation'}</strong> · {timeAgo(item.created_at)}</div>{item.body}</div>
                  </div>
                ) : (
                  <div key={`a${item.id}`} className="timeline-item event"><span style={{ width: 22 }} /><span><strong>{item.actor_name}</strong> {describe(item)} · {timeAgo(item.created_at)}</span></div>
                ))}
              </section>
            </div>

            <div className="drawer-side">
              <Prop label="Status">
                <select className="select select-sm" value={d.status_id} onChange={(e) => save({ statusId: e.target.value })} aria-label="Status">
                  {p?.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </Prop>
              <Prop label="Priority">
                <select className="select select-sm" value={d.priority} onChange={(e) => save({ priority: e.target.value })} aria-label="Priority">
                  {['urgent', 'high', 'medium', 'low'].map((x) => <option key={x}>{x}</option>)}
                </select>
              </Prop>
              <Prop label="Assignee">
                <select className="select select-sm" value={d.assignee_id ?? ''} onChange={(e) => save({ assigneeId: e.target.value || null })} aria-label="Assignee">
                  <option value="">Unassigned</option>
                  {p?.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
              </Prop>
              <Prop label="Type">
                <select className="select select-sm" value={d.type} onChange={(e) => save({ type: e.target.value })} aria-label="Type">
                  {['task', 'story', 'bug', 'epic', 'incident', 'request'].map((x) => <option key={x}>{x}</option>)}
                </select>
              </Prop>
              {p?.kind === 'software' && (
                <>
                  <Prop label="Sprint">
                    <select className="select select-sm" value={d.sprint_id ?? ''} onChange={(e) => save({ sprintId: e.target.value || null })} aria-label="Sprint">
                      <option value="">Backlog</option>
                      {p?.sprints.map((s) => <option key={s.id} value={s.id}>{s.name}{s.state === 'active' ? ' (active)' : ''}</option>)}
                    </select>
                  </Prop>
                  <Prop label="Story points">
                    <input className="input input-sm" type="number" min={0} defaultValue={d.story_points ?? ''} key={`sp${d.version}`} aria-label="Story points"
                      onBlur={(e) => { const v = e.target.value === '' ? null : Number(e.target.value); if (v !== d.story_points) save({ storyPoints: v }); }} />
                  </Prop>
                </>
              )}
              <Prop label="Due date">
                <input className="input input-sm" type="date" key={`due${d.version}`} defaultValue={d.due_at?.slice(0, 10) ?? ''} aria-label="Due date"
                  onChange={(e) => save({ dueAt: e.target.value ? new Date(e.target.value + 'T17:00:00').toISOString() : null })} />
              </Prop>
              <Prop label="Labels">
                <input className="input input-sm" key={`lb${d.version}`} defaultValue={d.labels.join(', ')} placeholder="add labels" aria-label="Labels"
                  onBlur={(e) => { const next = e.target.value.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean); if (next.join() !== d.labels.join()) save({ labels: next }); }} />
              </Prop>
              {d.sla_due_at && (
                <Prop label="SLA">
                  {d.resolved_at ? <span className={`badge ${d.sla_breached ? 'badge-danger' : 'badge-success'}`}>{d.sla_breached ? 'Breached' : 'Met'}</span>
                    : d.sla_breached || (slaLeft ?? 0) < 0 ? <span className="badge badge-danger">Breached {timeAgo(d.sla_due_at)}</span>
                    : <span className={`badge ${(slaLeft ?? 0) < 4 * 3600e3 ? 'badge-warning' : ''}`}>Due {timeAgo(d.sla_due_at)}</span>}
                </Prop>
              )}
              <Prop label="Reporter"><span className="row"><Avatar name={d.reporter_name} />{d.reporter_name}</span></Prop>
              <Prop label="Watchers"><span className="row">{d.watchers.map((w) => <Avatar key={w.id} name={w.name} />)}</span></Prop>
              <div className="subtle" style={{ fontSize: 11, display: 'grid', gap: 2 }}>
                <span>Created {timeAgo(d.created_at)}</span><span>Updated {timeAgo(d.updated_at)}</span><span>Version {d.version}</span>
              </div>
              <div className="row"><PriorityIcon p={d.priority} label /></div>
            </div>
          </div>
        )}
      </aside>
    </>
  );
}

const Prop = ({ label, children }: { label: string; children: React.ReactNode }) => <div><div className="prop-label">{label}</div>{children}</div>;

function toLocal(patch: Record<string, unknown>) {
  const map: Record<string, string> = { assigneeId: 'assignee_id', statusId: 'status_id', sprintId: 'sprint_id', storyPoints: 'story_points', dueAt: 'due_at' };
  return Object.fromEntries(Object.entries(patch).map(([k, v]) => [map[k] ?? k, v]));
}

function merge(d: Detail) {
  const items = [
    ...d.comments.map((c) => ({ ...c, kind: 'comment' as const })),
    ...d.activity.filter((a) => a.action !== 'commented').map((a) => ({ ...a, kind: 'event' as const })),
  ];
  return items.sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at));
}
