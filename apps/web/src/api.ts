export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
}

const TOKEN_KEY = 'relay.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

type Opts = { method?: string; body?: unknown; idempotent?: boolean; signal?: AbortSignal };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** fetch wrapper: bearer token, JSON errors, idempotency keys, and bounded retries for flaky networks. */
export async function api<T = any>(path: string, opts: Opts = {}): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' };
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.idempotent) headers['idempotency-key'] = crypto.randomUUID();
  const method = opts.method ?? 'GET';
  const canRetry = method === 'GET' || opts.idempotent;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`/api/v1${path}`, { method, headers, signal: opts.signal, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
    } catch (e) {
      if (canRetry && attempt < 2 && !(e instanceof DOMException)) { await sleep(300 * 2 ** attempt); continue; }
      throw new ApiError(0, 'network', "Can't reach the server. Check your connection.");
    }
    if ((res.status >= 502 || res.status === 429) && canRetry && attempt < 2) { await sleep(400 * 2 ** attempt); continue; }
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && path !== '/auth/login') { setToken(null); window.dispatchEvent(new Event('relay:logout')); }
      if (res.status >= 500 && !data.message) throw new ApiError(res.status, 'unavailable', 'The service is temporarily unavailable. Try again in a moment.');
      throw new ApiError(res.status, data.error ?? 'error', data.message ?? res.statusText, data.details);
    }
    return data as T;
  }
}

export type Phase = 'open' | 'in_progress' | 'done' | 'closed';
export type Priority = 'urgent' | 'high' | 'medium' | 'low';
export const CATEGORY_COLORS = ['indigo', 'blue', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'violet', 'slate'] as const;
export interface Category { id: string; name: string; color: string; emoji: string | null; slug: string | null; position: number; is_protected: boolean; archived_at: string | null; ticket_count?: number }
export interface Ticket {
  id: string; number: number; key: string; title: string; description: string; phase: Phase; priority: Priority; category_id: string; category_name: string; category_color: string; category_emoji: string | null; category_slug: string | null;
  due_at: string | null; remind_before: number[]; link_url: string | null; done_at: string | null; closed_at: string | null; missed_at: string | null; is_missed: boolean; late_minutes: number | null;
  version: number; created_at: string; updated_at: string; checklist_total: number; checklist_done: number; comment_count: number;
}
export interface CheckItem { id: string; text: string; done: boolean; position: number }
export interface TicketDetail extends Ticket {
  checklist: CheckItem[];
  comments: { id: string; body: string; created_at: string; author_name: string | null }[];
  activity: { id: number; action: string; changes: any; created_at: string; merged?: number }[];
}
export interface User { id: string; username: string; name: string; role: 'admin' | 'user'; reminder_email: string | null; email_reminders: boolean; email_available: boolean; push_available?: boolean; timezone: string }
export interface AdminUser { id: string; username: string; name: string; role: 'admin' | 'user'; is_active: boolean; reminder_email: string | null; ticket_count: number; created_at: string }

export const PHASE_LABEL: Record<Phase, string> = { open: 'Open', in_progress: 'In progress', done: 'Done', closed: 'Closed' };
export const PHASES: Phase[] = ['open', 'in_progress', 'done', 'closed'];
