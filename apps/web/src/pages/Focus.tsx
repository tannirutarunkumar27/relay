import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CATEGORY_LABEL, type Ticket } from '../api';
import { bucketFor, fmtDayTime, type Bucket } from '../lib/time';
import { enableNotifications, notifPermission } from '../lib/alerts';
import { useSession, useTickets } from '../store';
import { Button, CategoryIcon, FlipClock, Icon, useNow, useToast } from '../ui';
import QuickAdd from './QuickAdd';
import { TicketRow } from './TicketRow';
import { useState } from 'react';

const GROUPS: { key: Bucket | 'nodate' | 'done'; title: string }[] = [
  { key: 'overdue', title: 'Missed' }, { key: 'today', title: 'Today' }, { key: 'tomorrow', title: 'Tomorrow' },
  { key: 'week', title: 'This week' }, { key: 'later', title: 'Later' }, { key: 'nodate', title: 'No deadline' }, { key: 'done', title: 'Done, ready to close' },
];

function greeting(now: number, tz: string) {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date(now)));
  return h < 5 ? 'Still up' : h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Good night';
}

/** The memorable object: the next deadline as a ticket stub with a live departure-board countdown. */
function NextUp({ t, tz }: { t: Ticket; tz: string }) {
  const now = useNow(1000);
  const { patch } = useTickets();
  const [, setParams] = useSearchParams();
  const due = new Date(t.due_at!).getTime();
  const late = due < now;
  return (
    <section className={`nextup ${late ? 'is-late' : ''}`} aria-label="Next deadline">
      <div className="nextup-main">
        <div className="nextup-meta">
          {late && <span className="chip late"><Icon name="alert" />Missed</span>}
          <span className="chip"><CategoryIcon c={t.category} />{CATEGORY_LABEL[t.category]}</span>
          <span>{t.key}</span>
          {(t.priority === 'urgent' || t.priority === 'high') && <span className={`chip ${t.priority === 'urgent' ? 'late' : 'soon'}`}><Icon name="flag" />{t.priority === 'urgent' ? 'Urgent' : 'High priority'}</span>}
        </div>
        <h2>{t.title}</h2>
        <div className="nextup-meta"><Icon name="clock" />{fmtDayTime(t.due_at!, tz)}
          {t.checklist_total > 0 && <span className="chip"><Icon name="check" />{t.checklist_done} of {t.checklist_total} ready</span>}</div>
        <div className="nextup-actions">
          {t.phase === 'open' && <Button onClick={() => patch(t.id, { phase: 'in_progress' })}><Icon name="play" />Start</Button>}
          <Button variant="go" onClick={() => patch(t.id, { phase: 'done' })}><Icon name="check" />Mark done</Button>
          {t.link_url && <a className="btn" href={t.link_url} target="_blank" rel="noopener noreferrer"><Icon name="link" />Open link</a>}
          <Button variant="quiet" onClick={() => setParams((p) => { p.set('ticket', t.id); return p; })}>Details</Button>
        </div>
      </div>
      <div className="nextup-stub">
        <span className="stub-state">{late ? 'Late by' : 'Time left'}</span>
        <FlipClock ms={due - now} size="big" />
      </div>
    </section>
  );
}

export default function Focus() {
  const { user } = useSession();
  const tz = user!.timezone;
  const { tickets, loading, patch, remove } = useTickets();
  const toast = useToast();
  const now = useNow(30_000);
  const [perm, setPerm] = useState(notifPermission());

  const { next, grouped, counts } = useMemo(() => {
    const active = tickets.filter((t) => t.phase === 'open' || t.phase === 'in_progress');
    const dated = active.filter((t) => t.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
    const g: Record<string, Ticket[]> = { overdue: [], today: [], tomorrow: [], week: [], later: [], nodate: [], done: [] };
    for (const t of dated) g[bucketFor(new Date(t.due_at!).getTime(), now, tz)].push(t);
    g.nodate = active.filter((t) => !t.due_at);
    g.done = tickets.filter((t) => t.phase === 'done');
    return { next: dated[0], grouped: g, counts: { overdue: g.overdue.length, today: g.today.length } };
  }, [tickets, now, tz]);

  const onPhase = (t: Ticket, phase: Ticket['phase']) => {
    void patch(t.id, { phase }).then((u) => { if (u && phase === 'done') toast(`${t.key} marked done`, 'info', { label: 'Undo', run: () => void patch(t.id, { phase: 'open' }) }); });
  };
  const sub = counts.overdue || counts.today
    ? [counts.overdue && `${counts.overdue} missed`, counts.today && `${counts.today} due today`].filter(Boolean).join(', ')
    : tickets.length ? 'Nothing due today.' : 'Add your first ticket to get started.';

  return (
    <>
      <header className="page-head">
        <div className="grow"><h1>{greeting(now, tz)}, {user!.name.split(' ')[0]}</h1><div className="sub">{sub}</div></div>
      </header>

      {perm === 'default' && (
        <div className="conflict" style={{ marginBottom: 16 }}>
          <Icon name="bell" /><span className="grow">Turn on alerts so a deadline can't slip by while this tab is open.</span>
          <Button small onClick={async () => setPerm((await enableNotifications()) as typeof perm)}>Turn on</Button>
        </div>
      )}

      {counts.overdue > 0 && (
        <div className="missed-strip" role="status"><Icon name="alert" /><span className="grow"><b>{counts.overdue} missed deadline{counts.overdue === 1 ? '' : 's'}.</b> Mark {counts.overdue === 1 ? 'it' : 'them'} done, close {counts.overdue === 1 ? 'it' : 'them'}, or set a new time.</span></div>
      )}

      <QuickAdd />

      {next ? <NextUp key={next.id} t={next} tz={tz} /> : (
        <div className="nextup-empty"><h2>{loading ? 'Loading…' : 'No deadlines ahead'}</h2><div className="muted">Add a ticket with a date and time and it shows up here with a live countdown.</div></div>
      )}

      {GROUPS.map(({ key, title }) => {
        const items = grouped[key];
        if (!items.length) return null;
        return (
          <section key={key} className={`group ${key === 'overdue' ? 'is-late' : ''}`} aria-label={title}>
            {key === 'today' && (
              <div className="now-line" aria-hidden><span>Now, {new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(now)).toUpperCase()}</span></div>
            )}
            <div className="group-head"><h3>{title}</h3><span className="count">{items.length}</span></div>
            {items.map((t) => <TicketRow key={t.id} t={t} tz={tz} now={now} mode={key === 'overdue' ? 'late' : key === 'today' ? 'today' : 'other'} onPhase={onPhase} onDelete={(x) => void remove(x)} />)}
          </section>
        );
      })}
    </>
  );
}
