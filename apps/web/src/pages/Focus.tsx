import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { type Ticket } from '../api';
import { bucketFor, fmtDayTime, humanDelta, type Bucket } from '../lib/time';
import { enableNotifications, notifPermission } from '../lib/alerts';
import ThemeButton from '../ui/ThemeButton';
import { useNewTicket, useSession, useTickets } from '../store';
import { Button, CatChip, FlipClock, Icon, StatusChip, useNow, useToast } from '../ui';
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

/** The next deadline. Far away: "in 23h 55m" plus the exact date. In the last hour: the big departure-board countdown. */
function NextUp({ t, tz }: { t: Ticket; tz: string }) {
  const now = useNow(1000);
  const { patch } = useTickets();
  const [, setParams] = useSearchParams();
  const due = new Date(t.due_at!).getTime();
  const left = due - now;
  const late = left < 0;
  const urgent = !late && left <= 3600_000;
  const open = () => setParams((p) => { p.set('ticket', t.id); return p; });
  const active = t.phase === 'open' || t.phase === 'in_progress';
  return (
    <section className={`nextup ${late ? 'is-late' : ''} ${urgent ? 'is-urgent' : ''}`} aria-label="Next deadline" onClick={open}>
      <div className="nextup-top">
        <CatChip name={t.category_name} color={t.category_color} emoji={t.category_emoji} />
        {late ? <span className="chip late"><Icon name="alert" />Missed</span> : urgent && <span className="chip soon">Starting soon</span>}
        <span className="grow" />
        <div onClick={(e) => e.stopPropagation()}><StatusChip phase={t.phase} missed={late && active} label={t.key} onChange={(p) => patch(t.id, { phase: p })} /></div>
      </div>
      <h2>{t.title}</h2>
      {urgent ? (
        <div className="nextup-clock"><FlipClock ms={left} size="big" /></div>
      ) : (
        <div className={`nextup-when ${late ? 'late' : ''}`}>{late ? humanDelta(left).replace(' late', ' ago') : humanDelta(left)}</div>
      )}
      <div className="nextup-date"><Icon name="clock" />{fmtDayTime(t.due_at!, tz)}
        {t.checklist_total > 0 && <span className="chip"><Icon name="check" />{t.checklist_done}/{t.checklist_total}</span>}</div>
      <div className="nextup-foot" onClick={(e) => e.stopPropagation()}>
        {t.link_url && <a className="btn" href={t.link_url} target="_blank" rel="noopener noreferrer"><Icon name="link" />Open link</a>}
        <span className="grow" />
        {active && <button className="done-btn" onClick={() => patch(t.id, { phase: 'done' })} aria-label={`Mark ${t.key} done`}><Icon name="check" /></button>}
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
  const newTicket = useNewTicket();

  const { next, grouped, counts } = useMemo(() => {
    const active = tickets.filter((t) => t.phase === 'open' || t.phase === 'in_progress');
    const dated = active.filter((t) => t.due_at).sort((a, b) => a.due_at!.localeCompare(b.due_at!));
    const g: Record<string, Ticket[]> = { overdue: [], today: [], tomorrow: [], week: [], later: [], nodate: [], done: [] };
    for (const t of dated) g[bucketFor(new Date(t.due_at!).getTime(), now, tz)].push(t);
    g.nodate = active.filter((t) => !t.due_at);
    g.done = tickets.filter((t) => t.phase === 'done');
    return { next: dated.find((t) => new Date(t.due_at!).getTime() >= now) ?? dated[0], grouped: g, counts: { overdue: g.overdue.length, today: g.today.length } };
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
        <ThemeButton />
        <Button variant="primary" className="only-desktop-flex" onClick={newTicket}><Icon name="plus" />New ticket</Button>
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
