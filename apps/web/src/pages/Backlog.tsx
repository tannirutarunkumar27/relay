import { useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, ApiError, type Sprint, type Ticket } from '../api';
import { useData, useLiveReload } from '../store';
import { Button, EmptyState, Modal, Spinner, timeAgo, useToast } from '../ui';
import { ProjectHeader, useProject } from './Board';
import { BulkBar, TicketTable } from './Search';

export default function Backlog() {
  const { projectId, orgId } = useParams() as { projectId: string; orgId: string };
  const project = useProject(projectId);
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [hideDone, setHideDone] = useState(true);
  const [newSprint, setNewSprint] = useState(false);
  const [completing, setCompleting] = useState<Sprint | null>(null);

  const tickets = useData((signal) => api<{ items: Ticket[] }>(
    `/orgs/${orgId}/tickets?projectId=${projectId}&limit=200&q=${encodeURIComponent(`-type:epic ${hideDone ? 'is:open' : ''} order:rank`)}`, { signal }),
    [orgId, projectId, hideDone]);
  useLiveReload(tickets.reload, (t, p) => t.startsWith('ticket.') && p?.ticket?.project_id === projectId);

  const groups = useMemo(() => {
    const sprints = project.data?.sprints ?? [];
    const items = tickets.data?.items ?? [];
    return [
      ...sprints.sort((a, b) => (a.state === 'active' ? -1 : b.state === 'active' ? 1 : 0)).map((s) => ({ sprint: s as Sprint | null, items: items.filter((t) => t.sprint_id === s.id) })),
      { sprint: null, items: items.filter((t) => !t.sprint_id) },
    ];
  }, [project.data, tickets.data]);

  const refresh = () => { project.reload(true); tickets.reload(true); };
  const start = async (s: Sprint) => {
    try { await api(`/sprints/${s.id}/start`, { method: 'POST', body: { days: 14 } }); toast(`${s.name} started`); refresh(); }
    catch (e) { toast((e as ApiError).message, 'error'); }
  };
  const select = (id: string, on: boolean) => setSelected((s) => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; });

  return (
    <div>
      <ProjectHeader project={project.data}>
        <label className="row subtle" style={{ fontSize: 13 }}><input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> Hide done</label>
        {project.data?.kind === 'software' && <Button size="sm" variant="primary" onClick={() => setNewSprint(true)}>Create sprint</Button>}
      </ProjectHeader>
      <div className="page">
        {tickets.loading && !tickets.data ? <div className="empty"><Spinner /></div> : groups.map(({ sprint, items }) => {
          const pts = items.reduce((a, t) => a + (t.story_points ?? 0), 0);
          return (
            <section key={sprint?.id ?? 'backlog'} className="card" style={{ overflow: 'hidden' }} aria-label={sprint?.name ?? 'Backlog'}>
              <div className="group-head">
                <span>{sprint ? sprint.name : 'Backlog'}</span>
                {sprint?.state === 'active' && <span className="badge badge-success">Active</span>}
                <span className="subtle" style={{ fontWeight: 400 }}>{items.length} issues · {pts} pts{sprint?.goal ? ` · ${sprint.goal}` : ''}{sprint?.ends_at ? ` · ends ${timeAgo(sprint.ends_at)}` : ''}</span>
                <div className="grow" />
                {sprint?.state === 'planned' && <Button size="sm" onClick={() => start(sprint)}>Start sprint</Button>}
                {sprint?.state === 'active' && <Button size="sm" onClick={() => setCompleting(sprint)}>Complete sprint</Button>}
              </div>
              {items.length ? <TicketTable tickets={items} selected={selected} onSelect={select} />
                : <EmptyState title={sprint ? 'Plan this sprint' : 'Backlog is empty'}>{sprint ? 'Select tickets below and move them here.' : 'Nice work.'}</EmptyState>}
            </section>
          );
        })}
        <BulkBar orgId={orgId} ids={[...selected]} onDone={() => { setSelected(new Set()); refresh(); }} extra={project.data?.kind === 'software' && (
          <MoveToSprint sprints={project.data.sprints} ids={[...selected]} onDone={() => { setSelected(new Set()); refresh(); }} />
        )} />
      </div>
      {newSprint && <NewSprint projectId={projectId} count={project.data?.sprints.length ?? 0} onClose={() => setNewSprint(false)} onDone={refresh} />}
      {completing && <CompleteSprint sprint={completing} others={(project.data?.sprints ?? []).filter((s) => s.id !== completing.id)} onClose={() => setCompleting(null)} onDone={refresh} />}
    </div>
  );
}

function MoveToSprint({ sprints, ids, onDone }: { sprints: Sprint[]; ids: string[]; onDone: () => void }) {
  const toast = useToast();
  return (
    <select className="select select-sm" style={{ width: 'auto' }} value="" aria-label="Move to sprint" onChange={async (e) => {
      if (!e.target.value) return;
      try {
        await api('/tickets/bulk', { method: 'POST', body: { ids, patch: { sprintId: e.target.value === 'backlog' ? null : e.target.value } } });
        toast(`Moved ${ids.length} tickets`); onDone();
      } catch (err) { toast((err as ApiError).message, 'error'); }
    }}>
      <option value="">Move to…</option>
      {sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      <option value="backlog">Backlog</option>
    </select>
  );
}

function NewSprint({ projectId, count, onClose, onDone }: { projectId: string; count: number; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(`Sprint ${count + 15}`);
  const [goal, setGoal] = useState('');
  const submit = async () => { await api(`/projects/${projectId}/sprints`, { method: 'POST', body: { name, goal } }); onDone(); onClose(); };
  return (
    <Modal title="Create sprint" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit}>Create</Button></>}>
      <div className="modal-body">
        <div className="field"><label htmlFor="sn">Name</label><input id="sn" className="input" value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="field"><label htmlFor="sg">Goal</label><input id="sg" className="input" value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="What will this sprint achieve?" /></div>
      </div>
    </Modal>
  );
}

function CompleteSprint({ sprint, others, onClose, onDone }: { sprint: Sprint; others: Sprint[]; onClose: () => void; onDone: () => void }) {
  const [moveTo, setMoveTo] = useState('');
  const toast = useToast();
  const submit = async () => {
    const r = await api<{ carriedOver: number }>(`/sprints/${sprint.id}/complete`, { method: 'POST', body: { moveTo: moveTo || null } });
    toast(`${sprint.name} completed · ${r.carriedOver} issues carried over`); onDone(); onClose();
  };
  return (
    <Modal title={`Complete ${sprint.name}`} onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit}>Complete sprint</Button></>}>
      <div className="modal-body">
        <p className="muted" style={{ margin: 0 }}>Unfinished issues will be moved to:</p>
        <select className="select" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Carry over to">
          <option value="">Backlog</option>
          {others.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
    </Modal>
  );
}
