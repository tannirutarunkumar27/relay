import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, ApiError } from '../api';
import { useData } from '../store';
import { Button, EmptyState, Modal, Spinner, useToast } from '../ui';
import { ProjectHeader, useProject } from './Board';

interface Rule { id: string; name: string; trigger: string; conditions: { rql?: string; toStatus?: string }; actions: any[]; enabled: boolean; run_count: number }
const TRIGGERS = [['ticket.created', 'A ticket is created'], ['ticket.updated', 'A ticket is updated'], ['ticket.status_changed', 'A ticket changes status']];

const actionText = (a: any, members: Record<string, string>) => ({
  assign: `Assign to ${a.userId ? members[a.userId] ?? 'user' : 'nobody'}`, set_priority: `Set priority to ${a.value}`,
  add_label: `Add label "${a.value}"`, transition: `Move to "${a.status}"`, comment: `Comment: "${a.body}"`, notify: `Notify ${members[a.userId] ?? 'user'}`,
} as Record<string, string>)[a.type] ?? a.type;

export default function Automations() {
  const { projectId } = useParams() as { projectId: string };
  const project = useProject(projectId);
  const rules = useData((signal) => api<Rule[]>(`/projects/${projectId}/automations`, { signal }), [projectId]);
  const [creating, setCreating] = useState(false);
  const toast = useToast();
  const members = Object.fromEntries((project.data?.members ?? []).map((m) => [m.id, m.name]));

  const toggle = async (r: Rule) => { await api(`/automations/${r.id}`, { method: 'PATCH', body: { enabled: !r.enabled } }); rules.reload(true); };
  const remove = async (r: Rule) => { if (confirm(`Delete rule "${r.name}"?`)) { await api(`/automations/${r.id}`, { method: 'DELETE' }); rules.reload(true); toast('Rule deleted'); } };

  return (
    <div>
      <ProjectHeader project={project.data}><Button size="sm" variant="primary" onClick={() => setCreating(true)}>Create rule</Button></ProjectHeader>
      <div className="page">
        {rules.loading && !rules.data ? <div className="empty"><Spinner /></div> : !rules.data?.length ? (
          <EmptyState title="No automations yet" action={<Button variant="primary" onClick={() => setCreating(true)}>Create your first rule</Button>}>
            Automate triage, assignment and escalation. Rules run asynchronously via the worker and can't trigger each other.
          </EmptyState>
        ) : rules.data.map((r) => (
          <div key={r.id} className="card card-pad row" style={{ alignItems: 'flex-start', opacity: r.enabled ? 1 : 0.6 }}>
            <div className="grow col" style={{ gap: 6 }}>
              <strong>{r.name}</strong>
              <div className="row wrap" style={{ fontSize: 13 }}>
                <span className="badge badge-accent">When</span> {TRIGGERS.find((t) => t[0] === r.trigger)?.[1]}
                {r.conditions.toStatus && <> to <strong>{r.conditions.toStatus}</strong></>}
                {r.conditions.rql && <><span className="badge">If</span><code className="mono">{r.conditions.rql}</code></>}
              </div>
              <div className="row wrap" style={{ fontSize: 13 }}>
                <span className="badge badge-success">Then</span>
                {r.actions.map((a, i) => <span key={i} className="badge">{actionText(a, members)}</span>)}
              </div>
              <span className="subtle" style={{ fontSize: 12 }}>Ran {r.run_count} times</span>
            </div>
            <Button size="sm" onClick={() => toggle(r)} aria-pressed={r.enabled}>{r.enabled ? 'Enabled' : 'Disabled'}</Button>
            <Button size="sm" variant="ghost" onClick={() => remove(r)} aria-label={`Delete ${r.name}`}>🗑</Button>
          </div>
        ))}
      </div>
      {creating && project.data && <RuleModal projectId={projectId} members={project.data.members} statuses={project.data.statuses.map((s) => s.name)} onClose={() => setCreating(false)} onDone={() => rules.reload(true)} />}
    </div>
  );
}

function RuleModal({ projectId, members, statuses, onClose, onDone }: { projectId: string; members: { id: string; name: string }[]; statuses: string[]; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', trigger: 'ticket.created', rql: '', toStatus: '', actionType: 'add_label', value: '', userId: members[0]?.id ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const buildAction = () => {
    switch (f.actionType) {
      case 'assign': return { type: 'assign', userId: f.userId };
      case 'set_priority': return { type: 'set_priority', value: f.value || 'high' };
      case 'add_label': return { type: 'add_label', value: f.value };
      case 'transition': return { type: 'transition', status: f.value || statuses[0] };
      case 'comment': return { type: 'comment', body: f.value };
      default: return { type: 'notify', userId: f.userId, message: f.value || undefined };
    }
  };
  const submit = async () => {
    try {
      await api(`/projects/${projectId}/automations`, { method: 'POST', body: {
        name: f.name, trigger: f.trigger, conditions: { rql: f.rql, ...(f.toStatus ? { toStatus: f.toStatus } : {}) }, actions: [buildAction()],
      } });
      onDone(); onClose();
    } catch (e) { const ae = e as ApiError; setErr(ae.details?.[0] ? `${ae.details[0].path}: ${ae.details[0].message}` : ae.message); }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal title="Create automation rule" onClose={onClose} footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" onClick={submit}>Create rule</Button></>}>
      <div className="modal-body">
        <div className="field"><label htmlFor="rn">Name</label><input id="rn" className="input" value={f.name} onChange={set('name')} placeholder="Escalate urgent bugs" /></div>
        <div className="field"><label htmlFor="rt">When</label>
          <select id="rt" className="select" value={f.trigger} onChange={set('trigger')}>{TRIGGERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        {f.trigger === 'ticket.status_changed' && <div className="field"><label htmlFor="rs">…to status</label>
          <select id="rs" className="select" value={f.toStatus} onChange={set('toStatus')}><option value="">Any</option>{statuses.map((s) => <option key={s}>{s}</option>)}</select></div>}
        <div className="field"><label htmlFor="rq">Only if matches (RQL, optional)</label><input id="rq" className="input mono" value={f.rql} onChange={set('rql')} placeholder="type:bug priority:urgent" /></div>
        <div className="field"><label htmlFor="ra">Then</label>
          <select id="ra" className="select" value={f.actionType} onChange={set('actionType')}>
            <option value="add_label">Add label</option><option value="set_priority">Set priority</option><option value="assign">Assign to</option>
            <option value="transition">Move to status</option><option value="comment">Add comment</option><option value="notify">Notify someone</option>
          </select></div>
        {['assign', 'notify'].includes(f.actionType) && <select className="select" value={f.userId} onChange={set('userId')} aria-label="User">{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>}
        {f.actionType === 'set_priority' && <select className="select" value={f.value || 'high'} onChange={set('value')} aria-label="Priority">{['urgent', 'high', 'medium', 'low'].map((p) => <option key={p}>{p}</option>)}</select>}
        {f.actionType === 'transition' && <select className="select" value={f.value || statuses[0]} onChange={set('value')} aria-label="Status">{statuses.map((s) => <option key={s}>{s}</option>)}</select>}
        {['add_label', 'comment', 'notify'].includes(f.actionType) && <input className="input" value={f.value} onChange={set('value')} placeholder={f.actionType === 'add_label' ? 'label' : f.actionType === 'comment' ? 'Comment text' : 'Message (optional)'} aria-label="Value" />}
        {err && <div className="field-error" role="alert">{err}</div>}
      </div>
    </Modal>
  );
}
