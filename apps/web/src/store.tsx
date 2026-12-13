import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, getToken, setToken, type Category, type Ticket, type User } from './api';
import { applyAppearance, loadAppearance, resolveTheme, saveAppearance } from './lib/theme';
import type { Appearance } from './lib/themes';
import { beep, notify } from './lib/alerts';
import { useToast } from './ui';

/* ---------- Session ---------- */
interface Session {
  user: User | null; ready: boolean;
  login: (username: string, password: string) => Promise<void>; register: (username: string, name: string, password: string) => Promise<void>;
  logout: () => void; setUser: (u: User) => void;
}
const SessionCtx = createContext<Session>(null!);
export const useSession = () => useContext(SessionCtx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    (async () => {
      if (getToken()) { try { setUser(await api<User>('/me')); } catch { setToken(null); } }
      setReady(true);
    })();
    const out = () => setUser(null);
    window.addEventListener('relay:logout', out);
    return () => window.removeEventListener('relay:logout', out);
  }, []);
  const value: Session = {
    user, ready, setUser,
    login: async (username, password) => {
      const r = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { username, password } });
      setToken(r.token); setUser(r.user);
    },
    register: async (username, name, password) => {
      const r = await api<{ token: string; user: User }>('/auth/register', { method: 'POST', body: { username, name, password } });
      setToken(r.token); setUser(r.user);
    },
    logout: () => { setToken(null); setUser(null); },
  };
  return <SessionCtx.Provider value={value}>{children}</SessionCtx.Provider>;
}

/* ---------- Data hook: abort on unmount, optional polling, refresh when the tab is focused again ---------- */
export function useData<T>(fetcher: (signal: AbortSignal) => Promise<T>, deps: unknown[], opts: { every?: number } = {}) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<Error | null>(null);
  const [loading, setLoading] = useState(true);
  const fetchRef = useRef(fetcher);
  fetchRef.current = fetcher;
  const ctl = useRef<AbortController | null>(null);
  const reload = useCallback(async (quiet = false) => {
    ctl.current?.abort();
    const c = new AbortController();
    ctl.current = c;
    if (!quiet) setLoading(true);
    try {
      const d = await fetchRef.current(c.signal);
      if (!c.signal.aborted) { setData(d); setError(null); }
    } catch (e) {
      if (!c.signal.aborted) setError(e as Error);
    } finally {
      if (!c.signal.aborted) setLoading(false);
    }
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); return () => ctl.current?.abort(); }, deps);
  useEffect(() => {
    const refresh = () => { if (!document.hidden) reload(true); };
    const t = opts.every ? setInterval(refresh, opts.every) : undefined;
    document.addEventListener('visibilitychange', refresh);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', refresh); };
  }, [opts.every, reload]);
  return { data, setData, error, loading, reload };
}

/* ---------- Appearance (theme, background, accent) ---------- */
export function useAppearance() {
  const [a, setA] = useState<Appearance>(loadAppearance);
  const set = useCallback((patch: Partial<Appearance>) => setA((cur) => { const next = { ...cur, ...patch }; saveAppearance(next); return next; }), []);
  useEffect(() => { // follow the phone's setting live while mode is "system"
    if (a.mode !== 'system') return;
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const on = () => applyAppearance(a);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [a]);
  const resolved = resolveTheme(a);
  /** Sun/moon button: flips between light and dark, keeping the chosen backgrounds. */
  const toggle = useCallback(() => set({ mode: resolveTheme(a) === 'dark' ? 'light' : 'dark' }), [a, set]);
  return { a, set, resolved, toggle };
}

/* ---------- Categories (user-defined) ---------- */
interface CatCtx { categories: Category[]; reload: () => Promise<void>; create: (name: string, color?: string, emoji?: string) => Promise<Category> }
const CatCtx = createContext<CatCtx>(null!);
export const useCategories = () => useContext(CatCtx);
export function CategoriesProvider({ children }: { children: ReactNode }) {
  const q = useData((signal) => api<{ items: Category[] }>('/categories', { signal }), []);
  const create: CatCtx['create'] = async (name, color, emoji) => {
    const c = await api<Category>('/categories', { method: 'POST', body: { name, ...(color ? { color } : {}), ...(emoji ? { emoji } : {}) } });
    await q.reload(true);
    return c;
  };
  return <CatCtx.Provider value={{ categories: q.data?.items ?? [], reload: async () => q.reload(true), create }}>{children}</CatCtx.Provider>;
}

/* ---------- Tickets (everything not closed): shared by Focus, Board and the alert engine ---------- */
interface TicketsCtx {
  tickets: Ticket[]; loading: boolean; reload: (quiet?: boolean) => Promise<void>;
  patch: (id: string, patch: Record<string, unknown>) => Promise<Ticket | undefined>;
  create: (input: Record<string, unknown>) => Promise<Ticket>;
  remove: (t: Ticket) => Promise<boolean>;
}
const TicketsCtx = createContext<TicketsCtx>(null!);
export const useTickets = () => useContext(TicketsCtx);

export function TicketsProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const q = useData((signal) => api<{ items: Ticket[] }>('/tickets', { signal }), [], { every: 20_000 });
  const tickets = q.data?.items ?? [];
  const ticketsRef = useRef(tickets);
  ticketsRef.current = tickets;

  const patch: TicketsCtx['patch'] = async (id, body) => {
    const before = ticketsRef.current.find((t) => t.id === id);
    if (!before) return;
    const optimistic = { ...before, ...(body.phase ? { phase: body.phase as Ticket['phase'] } : {}), ...(body.dueAt !== undefined ? { due_at: body.dueAt as string | null } : {}) };
    q.setData({ items: ticketsRef.current.map((t) => (t.id === id ? optimistic : t)) });
    try {
      const updated = await api<Ticket>(`/tickets/${id}`, { method: 'PATCH', body: { ...body, version: before.version } });
      q.setData({ items: ticketsRef.current.map((t) => (t.id === id ? updated : t)).filter((t) => t.phase !== 'closed') });
      return updated;
    } catch (e) {
      q.setData({ items: ticketsRef.current.map((t) => (t.id === id ? before : t)) });
      toast((e as ApiError).message, 'error');
      void q.reload(true);
    }
  };
  const create: TicketsCtx['create'] = async (input) => {
    const t = await api<Ticket>('/tickets', { method: 'POST', body: input, idempotent: true });
    q.setData({ items: [...ticketsRef.current, t] });
    void q.reload(true);
    return t;
  };
  const remove: TicketsCtx['remove'] = async (t) => {
    if (!confirm(`Delete ${t.key}: "${t.title}"?`)) return false;
    try {
      await api(`/tickets/${t.id}`, { method: 'DELETE' });
      q.setData({ items: ticketsRef.current.filter((x) => x.id !== t.id) });
      toast(`Deleted ${t.key}`, 'info', {
        label: 'Undo',
        run: async () => {
          try { await api(`/tickets/${t.id}/restore`, { method: 'POST' }); await q.reload(true); toast(`Restored ${t.key}`); }
          catch (e) { toast((e as ApiError).message, 'error'); }
        },
      });
      return true;
    } catch (e) { toast((e as ApiError).message, 'error'); return false; }
  };
  return <TicketsCtx.Provider value={{ tickets, loading: q.loading && !q.data, reload: q.reload, patch, create, remove }}>{children}</TicketsCtx.Provider>;
}

/* ---------- Alert engine: pre-alerts at each reminder offset, a louder alert at the deadline ---------- */
const readJson = <T,>(k: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? '') as T; } catch { return fallback; } };

export function useAlerts(tickets: Ticket[], now: number) {
  const toast = useToast();
  const [ack, setAck] = useState<Record<string, string>>(() => readJson('relay.ack', {}));
  const [snoozed, setSnoozed] = useState<Record<string, number>>(() => readJson('relay.snooze', {}));
  const notified = useRef<Set<string>>(new Set(readJson<string[]>('relay.notified', [])));

  const mark = (key: string) => {
    notified.current.add(key);
    localStorage.setItem('relay.notified', JSON.stringify([...notified.current].slice(-300)));
  };

  useEffect(() => {
    for (const t of tickets) {
      if (!t.due_at || (t.phase !== 'open' && t.phase !== 'in_progress')) continue;
      const due = new Date(t.due_at).getTime();
      for (const off of t.remind_before) {
        const fireAt = due - off * 60_000;
        const key = `${t.id}:${t.due_at}:${off}`;
        if (now < fireAt || now - fireAt > 5 * 60_000 || notified.current.has(key)) continue;
        mark(key);
        const label = off === 0 ? 'Due now' : off % 1440 === 0 ? `Due in ${off / 1440} day` : off % 60 === 0 ? `Due in ${off / 60} hour${off === 60 ? '' : 's'}` : `Due in ${off} minutes`;
        void notify(`${label}: ${t.title}`, t.key, `/?ticket=${t.id}`, key);
        if (off === 0) beep(3); else beep(1);
        toast(`${label}: ${t.title}`);
      }
    }
  }, [tickets, now, toast]);

  const dueNow = tickets.filter((t) => t.due_at && (t.phase === 'open' || t.phase === 'in_progress') && new Date(t.due_at).getTime() <= now && now - new Date(t.due_at).getTime() < 2 * 3600_000 // older misses live in the Missed list, not in a banner
    && ack[t.id] !== t.due_at && (snoozed[t.id] ?? 0) <= now).sort((a, b) => a.due_at!.localeCompare(b.due_at!));

  useEffect(() => { document.title = dueNow.length ? `(${dueNow.length}) Due now · Relay` : 'Relay'; }, [dueNow.length]);

  return {
    dueNow,
    dismiss: (t: Ticket) => { const next = { ...ack, [t.id]: t.due_at! }; setAck(next); localStorage.setItem('relay.ack', JSON.stringify(next)); },
    snoozeLocal: (t: Ticket, minutes: number) => { const next = { ...snoozed, [t.id]: Date.now() + minutes * 60_000 }; setSnoozed(next); localStorage.setItem('relay.snooze', JSON.stringify(next)); },
  };
}

/* ---------- "New ticket" opener, so any page can start the form ---------- */
export const NewTicketCtx = createContext<() => void>(() => {});
export const useNewTicket = () => useContext(NewTicketCtx);
