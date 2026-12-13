import { useSearchParams } from 'react-router-dom';
import { type Ticket } from '../api';
import { fmtDay, fmtTime, humanDelta } from '../lib/time';
import { CategoryIcon, Icon, PhaseDot } from '../ui';

export type RowMode = 'late' | 'today' | 'other';

export function TicketRow({ t, tz, now, mode, onPhase, onDelete }: {
  t: Ticket; tz: string; now: number; mode: RowMode; onPhase: (t: Ticket, phase: Ticket['phase']) => void; onDelete: (t: Ticket) => void;
}) {
  const [, setParams] = useSearchParams();
  const due = t.due_at ? new Date(t.due_at).getTime() : null;
  const active = t.phase === 'open' || t.phase === 'in_progress';
  const missed = active && due !== null && due < now;
  const soon = active && due !== null && !missed && due - now < 24 * 3600_000;
  const open = () => setParams((p) => { p.set('ticket', t.id); return p; });
  return (
    <div className={`item ${missed ? 'is-late' : ''} ${!active ? 'is-done' : ''}`} role="button" tabIndex={0} onClick={open} onKeyDown={(e) => e.key === 'Enter' && open()}
      aria-label={`${t.key} ${t.title}${missed ? ', missed' : ''}`}>
      <div className="item-time">
        {due !== null ? <><b>{fmtTime(due, tz)}</b><span>{mode === 'other' || !active ? fmtDay(due, tz) : humanDelta(due - now)}</span></> : <span>No deadline</span>}
      </div>
      <PhaseDot phase={t.phase} missed={missed} label={missed ? `${t.key} missed. Mark done` : active ? `Mark ${t.key} done` : `Reopen ${t.key}`} onClick={() => onPhase(t, active ? 'done' : 'open')} />
      <div style={{ minWidth: 0 }}>
        <div className="item-title">{t.title}</div>
        <div className="item-meta">
          {missed && <span className="chip late" style={{ minHeight: 24 }}>Missed, {humanDelta(due! - now)}</span>}
          <span className="m"><CategoryIcon c={t.category} />{t.key}</span>
          {(t.priority === 'urgent' || t.priority === 'high') && active && <span className={`m ${t.priority === 'urgent' ? 'late' : 'soon'}`}><Icon name="flag" />{t.priority === 'urgent' ? 'Urgent' : 'High'}</span>}
          {t.checklist_total > 0 && <span className="m"><Icon name="check" />{t.checklist_done}/{t.checklist_total}</span>}
          {t.comment_count > 0 && <span className="m"><Icon name="comment" />{t.comment_count}</span>}
          {t.link_url && <span className="m"><Icon name="link" />Link</span>}
          {soon && mode !== 'today' && <span className="m soon">{humanDelta(due! - now)}</span>}
        </div>
      </div>
      <div className="item-right">
        {t.phase === 'open' && active && !missed && <button className="chip" onClick={(e) => { e.stopPropagation(); onPhase(t, 'in_progress'); }}><Icon name="play" style={{ width: 12, height: 12 }} />Start</button>}
        {t.phase === 'done' && <button className="chip go" onClick={(e) => { e.stopPropagation(); onPhase(t, 'closed'); }}>Close</button>}
        <button className="icon-btn" aria-label={`Edit ${t.key}`} title="Edit" onClick={(e) => { e.stopPropagation(); open(); }}><Icon name="edit" /></button>
        <button className="icon-btn danger" aria-label={`Delete ${t.key}`} title="Delete" onClick={(e) => { e.stopPropagation(); onDelete(t); }}><Icon name="trash" /></button>
      </div>
    </div>
  );
}
