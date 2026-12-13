import { useSearchParams } from 'react-router-dom';
import { type Ticket } from '../api';
import { fmtDay, fmtTime, relText } from '../lib/time';
import { CatChip, Icon, PhaseDot, RowMenu, StatusChip } from '../ui';

export type RowMode = 'late' | 'today' | 'other';

/** One ticket: check circle, title (2 lines), when (relative + exact), category chip, status chip, and Edit/Delete. */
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
    <div className={`item ${missed ? 'is-late' : ''} ${!active ? 'is-done' : ''}`} role="button" tabIndex={0} onClick={open} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) open(); }}
      aria-label={`${t.key} ${t.title}${missed ? ', missed' : ''}`}>
      <PhaseDot phase={t.phase} missed={missed} label={missed ? `${t.key} missed. Mark done` : active ? `Mark ${t.key} done` : `Reopen ${t.key}`} onClick={() => onPhase(t, active ? 'done' : 'open')} />
      <div className="item-main">
        <div className="item-title">{t.title}</div>
        <div className="item-when">
          {due !== null ? (
            <>
              <span className={missed ? 'late' : soon ? 'soon' : ''}>{active ? relText(due, now, missed) : fmtDay(due, tz)}</span>
              <span className="dot" aria-hidden>·</span>
              <span>{mode === 'today' || mode === 'late' ? '' : `${fmtDay(due, tz)}, `}{fmtTime(due, tz)}</span>
            </>
          ) : <span>No deadline</span>}
        </div>
        <div className="item-meta">
          <CatChip name={t.category_name} color={t.category_color} emoji={t.category_emoji} small />
          {(t.priority === 'urgent' || t.priority === 'high') && active && <span className={`m ${t.priority === 'urgent' ? 'late' : 'soon'}`}><Icon name="flag" />{t.priority === 'urgent' ? 'Urgent' : 'High'}</span>}
          {t.checklist_total > 0 && <span className="m"><Icon name="check" />{t.checklist_done}/{t.checklist_total}</span>}
          {t.comment_count > 0 && <span className="m"><Icon name="comment" />{t.comment_count}</span>}
          <span className="m key">{t.key}</span>
        </div>
      </div>
      <div className="item-right" onClick={(e) => e.stopPropagation()}>
        <StatusChip phase={t.phase} missed={missed} label={t.key} onChange={(p) => onPhase(t, p)} />
        <span className="only-desktop">
          <button className="icon-btn" aria-label={`Edit ${t.key}`} title="Edit" onClick={open}><Icon name="edit" /></button>
          <button className="icon-btn danger" aria-label={`Delete ${t.key}`} title="Delete" onClick={() => onDelete(t)}><Icon name="trash" /></button>
        </span>
        <span className="only-phone"><RowMenu label={t.key} onEdit={open} onDelete={() => onDelete(t)} /></span>
      </div>
    </div>
  );
}
