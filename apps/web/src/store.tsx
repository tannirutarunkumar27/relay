import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, getToken, setToken, type Member, type Org } from './api';
import { realtime } from './realtime';

interface User { id: string; name: string; email: string }
interface Session {
  user: User | null; orgs: Org[]; ready: boolean;
  login: (token: string) => Promise<void>; logout: () => void; refreshOrgs: () => Promise<void>;
}
const Ctx = createContext<Session>(null!);
export const useSession = () => useContext(Ctx);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [ready, setReady] = useState(false);

  const load = useCallback(async () => {
    if (!getToken()) { setReady(true); return; }
    try {
      const me = await api<{ user: User; orgs: Org[] }>('/me');
      setUser(me.user); setOrgs(me.orgs); realtime.start();
    } catch { setToken(null); }
    setReady(true);
  }, []);

  useEffect(() => {
    load();
    const out = () => { setUser(null); realtime.stop(); };
    window.addEventListener('relay:logout', out);
    return () => window.removeEventListener('relay:logout', out);
  }, [load]);

  const value: Session = {
    user, orgs, ready,
    login: async (token) => { setToken(token); await load(); },
    logout: () => { setToken(null); setUser(null); setOrgs([]); realtime.stop(); },
    refreshOrgs: load,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

/** Minimal data hook: loading/error state, abort on unmount, manual reload, local mutation. */
export function useData<T>(fetcher: (signal: AbortSignal) => Promise<T>, deps: unknown[]) {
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
  return { data, setData, error, loading, reload };
}

/** Debounced reload when realtime events arrive (coalesces bursts, e.g. bulk edits). */
export function useLiveReload(reload: (quiet: boolean) => void, filter: (topic: string, payload: any) => boolean) {
  const f = useRef(filter);
  f.current = filter;
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | undefined;
    const off = realtime.on((ev) => {
      if (!f.current(ev.topic, ev.payload)) return;
      clearTimeout(t);
      t = setTimeout(() => reload(true), 250);
    });
    return () => { off(); clearTimeout(t); };
  }, [reload]);

  // No WebSocket (e.g. serverless deployments): fall back to a slow quiet refresh so views stay reasonably fresh.
  useEffect(() => {
    let poll: ReturnType<typeof setInterval> | undefined;
    const off = realtime.onStatus((on) => {
      clearInterval(poll);
      if (!on) poll = setInterval(() => { if (!document.hidden) reload(true); }, 20_000);
    });
    return () => { off(); clearInterval(poll); };
  }, [reload]);
}

const membersCache = new Map<string, Promise<Member[]>>();
export function useMembers(orgId: string) {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    if (!membersCache.has(orgId)) membersCache.set(orgId, api<Member[]>(`/orgs/${orgId}/members`));
    membersCache.get(orgId)!.then(setMembers).catch(() => membersCache.delete(orgId));
  }, [orgId]);
  return members;
}

export function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    (localStorage.getItem('relay.theme') as 'light' | 'dark') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  useEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('relay.theme', theme); }, [theme]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))] as const;
}
