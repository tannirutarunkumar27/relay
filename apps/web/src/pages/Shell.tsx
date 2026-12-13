import { useCallback, useEffect, useState } from 'react';
import { NavLink, Outlet, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import { useSession, useTheme, useTickets, TicketsProvider, useAlerts } from '../store';
import { Button, FlipClock, Icon, Logo, Modal, useNow, useToast } from '../ui';
import { humanDelta } from '../lib/time';
import QuickAdd from './QuickAdd';
import TicketDrawer from './TicketDrawer';

/** Alerts that need you now: sticks to the top until you act on them. */
function AlertsBar() {
  const { tickets, patch, reload } = useTickets();
  const now = useNow(1000);
  const toast = useToast();
  const [, setParams] = useSearchParams();
  const { dueNow, dismiss, snoozeLocal } = useAlerts(tickets, now);
  if (!dueNow.length) return null;
  const snooze = async (id: string, minutes: number, t: (typeof dueNow)[number]) => {
    try { await api(`/tickets/${id}/snooze`, { method: 'POST', body: { minutes } }); snoozeLocal(t, minutes); toast(`I'll remind you in ${minutes} minutes`); void reload(true); }
    catch (e) { toast((e as Error).message, 'error'); }
  };
  return (
    <div className="alerts" role="alert" aria-live="assertive">
      {dueNow.slice(0, 3).map((t) => (
        <div className="alert" key={t.id}>
          <FlipClock ms={new Date(t.due_at!).getTime() - now} size="sm" />
          <div>
            <h3>{t.title}</h3>
            <div className="sub">{t.key} is due. {humanDelta(new Date(t.due_at!).getTime() - now)}</div>
          </div>
          <div className="actions">
            {t.phase === 'open' && <Button small onClick={() => patch(t.id, { phase: 'in_progress' })}><Icon name="play" />Start</Button>}
            <Button small variant="go" onClick={() => patch(t.id, { phase: 'done' })}><Icon name="check" />Done</Button>
            <Button small onClick={() => patch(t.id, { phase: 'closed' })}>Close</Button>
            <Button small onClick={() => snooze(t.id, 10, t)}><Icon name="snooze" />Snooze 10 min</Button>
            <Button small onClick={() => setParams((p) => { p.set('ticket', t.id); return p; })}>Details</Button>
            <Button small variant="quiet" style={{ color: '#9FB0D6' }} onClick={() => dismiss(t)}>Dismiss</Button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Frame() {
  const { user, logout } = useSession();
  const [theme, toggleTheme] = useTheme();
  const [adding, setAdding] = useState(false);
  const [params, setParams] = useSearchParams();
  const ticketId = params.get('ticket');
  const closeTicket = useCallback(() => setParams((p) => { p.delete('ticket'); return p; }, { replace: true }), [setParams]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
      if (!typing && !e.metaKey && !e.ctrlKey && e.key === 'n') { e.preventDefault(); setAdding(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const link = ({ isActive }: { isActive: boolean }) => `rail-link${isActive ? ' active' : ''}`;
  return (
    <div className="app">
      <nav className="rail" aria-label="Main">
        <Logo />
        <NavLink to="/" end className={link}><Icon name="focus" />Focus</NavLink>
        <NavLink to="/all" className={link}><Icon name="list" />All</NavLink>
        {user!.role === 'admin' && <NavLink to="/admin" className={link}><Icon name="users" />Users</NavLink>}
        <div className="grow" />
        <button className="rail-link" onClick={() => setAdding(true)} aria-label="New ticket (n)"><Icon name="plus" />New</button>
        <button className="rail-link" onClick={toggleTheme} aria-label="Toggle dark mode"><Icon name={theme === 'dark' ? 'sun' : 'moon'} />{theme === 'dark' ? 'Light' : 'Dark'}</button>
        <NavLink to="/settings" className={link}><Icon name="gear" />Settings</NavLink>
        <button className="rail-link" onClick={logout} aria-label="Sign out"><Icon name="out" />Sign out</button>
      </nav>

      <main className="main">
        <AlertsBar />
        <Outlet />
      </main>

      <nav className="tabbar" aria-label="Main" style={{ gridTemplateColumns: `repeat(${user!.role === 'admin' ? 5 : 4}, 1fr)` }}>
        <NavLink to="/" end className={link}><Icon name="focus" />Focus</NavLink>
        <NavLink to="/all" className={link}><Icon name="list" />All</NavLink>
        <button className="add" onClick={() => setAdding(true)} aria-label="New ticket"><Icon name="plus" style={{ width: 26, height: 26 }} /></button>
        {user!.role === 'admin' && <NavLink to="/admin" className={link}><Icon name="users" />Users</NavLink>}
        <NavLink to="/settings" className={link}><Icon name="gear" />Me</NavLink>
      </nav>

      {adding && <Modal title="New ticket" onClose={() => setAdding(false)}><QuickAdd autoFocus compact onCreated={() => setAdding(false)} /></Modal>}
      {ticketId && <TicketDrawer key={ticketId} id={ticketId} onClose={closeTicket} />}
    </div>
  );
}

export default function Shell() {
  return <TicketsProvider><Frame /></TicketsProvider>;
}
