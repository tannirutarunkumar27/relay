import { useState } from 'react';
import { api, PHASES, PHASE_LABEL, type Ticket } from '../api';
import { useCategories, useData, useSession, useTickets } from '../store';
import ThemeButton from '../ui/ThemeButton';
import { Icon, useNow, useToast } from '../ui';
import { TicketRow } from './TicketRow';

export default function All() {
  const { user } = useSession();
  const tz = user!.timezone;
  const toast = useToast();
  const { reload: reloadShared, remove } = useTickets();
  const { categories } = useCategories();
  const now = useNow(30_000);
  const [q, setQ] = useState('');
  const [phase, setPhase] = useState('');
  const [category, setCategory] = useState('');
  const [due, setDue] = useState('');

  const qs = new URLSearchParams({ includeClosed: 'true' });
  if (q.trim()) qs.set('q', q.trim());
  if (phase) qs.set('phase', phase);
  if (category) qs.set('categoryId', category);
  if (due) qs.set('due', due);
  const data = useData(async (signal) => {
    await new Promise((r) => setTimeout(r, q ? 200 : 0)); // debounce typing
    if (signal.aborted) throw new DOMException('aborted', 'AbortError');
    return api<{ items: Ticket[] }>(`/tickets?${qs}`, { signal });
  }, [q, phase, category, due], { every: 30_000 });
  const items = data.data?.items ?? [];

  const onPhase = async (t: Ticket, p: Ticket['phase']) => {
    try { await api(`/tickets/${t.id}`, { method: 'PATCH', body: { phase: p, version: t.version } }); void data.reload(true); void reloadShared(true); }
    catch (e) { toast((e as Error).message, 'error'); }
  };

  return (
    <>
      <header className="page-head"><div className="grow"><h1>All tickets</h1><div className="sub">{data.loading && !data.data ? 'Loading…' : `${items.length} ticket${items.length === 1 ? '' : 's'}`}</div></div><ThemeButton /></header>
      <div className="filters">
        <div className="search"><Icon name="search" /><input className="input" placeholder="Search title, notes or TKT-12" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tickets" /></div>
        <select className="select filter-select" value={phase} onChange={(e) => setPhase(e.target.value)} aria-label="Phase">
          <option value="">Any phase</option><option value="missed">Missed</option>{PHASES.map((p) => <option key={p} value={p}>{PHASE_LABEL[p]}</option>)}
        </select>
        <select className="select filter-select" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category">
          <option value="">Any category</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.emoji ? `${c.emoji} ` : ''}{c.name}</option>)}
        </select>
        <select className="select filter-select" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Deadline">
          <option value="">Any deadline</option><option value="missed">Missed</option><option value="today">Due today</option><option value="none">No deadline</option>
        </select>
      </div>
      {items.map((t) => <TicketRow key={t.id} t={t} tz={tz} now={now} mode="other" onPhase={onPhase} onDelete={async (x) => { if (await remove(x)) void data.reload(true); }} />)}
      {!items.length && !data.loading && <div className="empty">No tickets match. Try clearing a filter.</div>}
    </>
  );
}
