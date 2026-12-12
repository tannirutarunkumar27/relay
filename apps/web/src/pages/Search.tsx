import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, ApiError, type Ticket } from '../api';
import { useData, useLiveReload, useMembers } from '../store';
import { Avatar, Button, EmptyState, PriorityIcon, Spinner, StatusBadge, TypeIcon, timeAgo, useToast } from '../ui';

const PRESETS = [
  ['My open work', 'assignee:me is:open order:-priority'],
  ['Urgent & high', 'priority:urgent,high is:open order:sla'],
  ['SLA breached', 'is:breached is:open'],
  ['Overdue', 'is:overdue order:due'],
  ['Unassigned', 'is:unassigned is:open order:-created'],
  ['Resolved this week', 'is:resolved resolved>7d order:-updated'],
  ['Bugs', 'type:bug is:open'],
];

export function TicketTable({ tickets, selected, onSelect, showProject = true }: {
  tickets: Ticket[]; selected?: Set<string>; onSelect?: (id: string, on: boolean) => void; showProject?: boolean;
}) {
  const [, setParams] = useSearchParams();
  return (
    <table className="table">
      <thead><tr>
        {onSelect && <th style={{ width: 32 }}><span className="sr-only">Select</span></th>}
        <th style={{ width: 110 }}>Key</th><th>Title</th><th style={{ width: 150 }}>Status</th><th style={{ width: 90 }}>Priority</th>
        <th style={{ width: 150 }}>Assignee</th>{showProject && <th style={{ width: 70 }}>Pts</th>}<th style={{ width: 90 }}>Updated</th>
      </tr></thead>
      <tbody>
        {tickets.map((t) => (
          <tr key={t.id} aria-selected={selected?.has(t.id)} onClick={() => setParams((p) => { p.set('ticket', t.id); return p; })}>
            {onSelect && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={selected?.has(t.id) ?? false} onChange={(e) => onSelect(t.id, e.target.checked)} aria-label={`Select ${t.key}`} /></td>}
            <td><span className="row"><TypeIcon t={t.type} /><span className="mono subtle">{t.key}</span></span></td>
            <td><span className="row"><span className="truncate" style={{ maxWidth: 520 }}>{t.title}</span>
              {t.labels.slice(0, 2).map((l) => <span key={l} className="badge">{l}</span>)}
              {t.sla_breached && t.status_category !== 'done' && <span className="badge badge-danger">SLA</span>}</span></td>
            <td><StatusBadge name={t.status_name} cat={t.status_category} /></td>
            <td><PriorityIcon p={t.priority} label /></td>
            <td><span className="row"><Avatar name={t.assignee_name} /><span className="truncate">{t.assignee_name ?? <span className="subtle">—</span>}</span></span></td>
            {showProject && <td className="subtle">{t.story_points ?? '—'}</td>}
            <td className="subtle">{timeAgo(t.updated_at)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function BulkBar({ orgId, ids, onDone, extra }: { orgId: string; ids: string[]; onDone: () => void; extra?: React.ReactNode }) {
  const members = useMembers(orgId);
  const toast = useToast();
  const apply = async (patch: Record<string, unknown>) => {
    try {
      const r = await api<{ updated: number }>('/tickets/bulk', { method: 'POST', body: { ids, patch } });
      toast(`Updated ${r.updated} tickets`); onDone();
    } catch (e) { toast((e as ApiError).message, 'error'); }
  };
  if (!ids.length) return null;
  return (
    <div className="bulkbar" role="toolbar" aria-label="Bulk actions">
      <strong style={{ fontSize: 13 }}>{ids.length} selected</strong>
      <select className="select select-sm" style={{ width: 'auto' }} value="" onChange={(e) => e.target.value && apply({ priority: e.target.value })} aria-label="Set priority">
        <option value="">Priority…</option>{['urgent', 'high', 'medium', 'low'].map((p) => <option key={p}>{p}</option>)}
      </select>
      <select className="select select-sm" style={{ width: 'auto' }} value="" onChange={(e) => e.target.value && apply({ assigneeId: e.target.value === 'none' ? null : e.target.value })} aria-label="Assign">
        <option value="">Assign…</option><option value="none">Unassigned</option>{members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
      </select>
      {extra}
      <Button size="sm" variant="ghost" onClick={onDone}>Clear</Button>
    </div>
  );
}

export default function Search() {
  const { orgId } = useParams() as { orgId: string };
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const [input, setInput] = useState(q);
  const [items, setItems] = useState<Ticket[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [help, setHelp] = useState(false);
  useEffect(() => setInput(q), [q]);

  const res = useData(async (signal) => {
    const r = await api<{ items: Ticket[]; nextCursor: string | null }>(`/orgs/${orgId}/tickets?limit=50&q=${encodeURIComponent(q)}`, { signal });
    setItems(r.items); setCursor(r.nextCursor); return r;
  }, [orgId, q]);
  useLiveReload(res.reload, (t) => t.startsWith('ticket.'));

  const more = async () => {
    const r = await api<{ items: Ticket[]; nextCursor: string | null }>(`/orgs/${orgId}/tickets?limit=50&q=${encodeURIComponent(q)}&cursor=${cursor}`);
    setItems((x) => [...x, ...r.items]); setCursor(r.nextCursor);
  };
  const run = (query: string) => setParams((p) => { p.set('q', query); return p; });

  return (
    <div className="page">
      <div className="page-header"><h1>Search</h1></div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); run(input); }}>
        <input className="input mono grow" value={input} onChange={(e) => setInput(e.target.value)} aria-label="RQL query"
          placeholder='priority:urgent,high is:open assignee:me label:api created>7d "login"' />
        <Button variant="primary" type="submit">Search</Button>
        <Button type="button" variant="ghost" onClick={() => setHelp(!help)} aria-expanded={help}>RQL help</Button>
      </form>
      <div className="row wrap">
        {PRESETS.map(([label, query]) => (
          <Button key={label} size="sm" variant={q === query ? 'primary' : 'default'} onClick={() => run(query)}>{label}</Button>
        ))}
      </div>
      {help && (
        <div className="card card-pad" style={{ fontSize: 13 }}>
          <strong>Relay Query Language</strong>
          <div className="grid-3" style={{ marginTop: 8 }}>
            <div><code>status:"In Review",done</code><br /><code>category:todo,in_progress</code><br /><code>priority:urgent,high</code><br /><code>type:bug</code> · <code>-type:epic</code></div>
            <div><code>assignee:me|none|email</code><br /><code>label:api</code> · <code>project:ENG</code><br /><code>sprint:active|backlog|"Sprint 14"</code><br /><code>key:ENG-12</code></div>
            <div><code>is:open|resolved|breached|overdue|unassigned</code><br /><code>created&gt;7d</code> · <code>updated&lt;2026-01-01</code><br /><code>points&gt;=3</code><br /><code>order:-priority|created|due|sla</code> · free text</div>
          </div>
        </div>
      )}
      {res.error ? <EmptyState title="Invalid query">{res.error.message}</EmptyState>
        : res.loading && !res.data ? <div className="empty"><Spinner /></div>
        : !items.length ? <EmptyState title="No tickets match">Try a broader query.</EmptyState>
        : (
          <div className="card" style={{ overflow: 'hidden' }}>
            <TicketTable tickets={items} selected={selected} onSelect={(id, on) => setSelected((s) => { const n = new Set(s); on ? n.add(id) : n.delete(id); return n; })} />
            {cursor && <div style={{ padding: 12, textAlign: 'center' }}><Button onClick={more}>Load more</Button></div>}
          </div>
        )}
      <BulkBar orgId={orgId} ids={[...selected]} onDone={() => { setSelected(new Set()); res.reload(true); }} />
    </div>
  );
}
