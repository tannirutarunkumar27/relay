export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: any) { super(message); }
}

const TOKEN_KEY = 'relay.token';
export const getToken = () => localStorage.getItem(TOKEN_KEY);
export const setToken = (t: string | null) => (t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY));

type Opts = { method?: string; body?: unknown; idempotent?: boolean; signal?: AbortSignal };

/** Fetch wrapper: auth header, JSON envelope, idempotency keys and bounded retries for transient failures. */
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
      throw new ApiError(0, 'network', 'Network error — check your connection');
    }
    if ((res.status >= 502 || res.status === 429) && canRetry && attempt < 2) { await sleep(400 * 2 ** attempt); continue; }
    if (res.status === 204) return undefined as T;
    const data = await res.json().catch(() => ({}));
    if (!res.ok && res.status >= 500 && !data.message) {
      throw new ApiError(res.status, 'unavailable', 'The service is temporarily unavailable. Please try again in a moment.');
    }
    if (!res.ok) {
      if (res.status === 401 && path !== '/auth/login') { setToken(null); window.dispatchEvent(new Event('relay:logout')); }
      throw new ApiError(res.status, data.error ?? 'error', data.message ?? res.statusText, data.details);
    }
    return data as T;
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface Ticket {
  id: string; key: string; number: number; project_id: string; project_key: string; org_id: string;
  type: TicketType; title: string; description: string; status_id: string; status_name: string;
  status_category: Category; priority: Priority; assignee_id: string | null; assignee_name: string | null;
  reporter_id: string; reporter_name: string; parent_id: string | null; sprint_id: string | null; sprint_name: string | null;
  story_points: number | null; labels: string[]; rank: number; due_at: string | null; sla_due_at: string | null;
  sla_breached: boolean; resolved_at: string | null; version: number; created_at: string; updated_at: string;
}
export type Priority = 'urgent' | 'high' | 'medium' | 'low';
export type TicketType = 'epic' | 'story' | 'task' | 'bug' | 'incident' | 'request';
export type Category = 'todo' | 'in_progress' | 'done';
export interface Status { id: string; name: string; category: Category; position: number; wip_limit: number | null }
export interface Member { id: string; name: string; email: string; role: string }
export interface Sprint { id: string; name: string; goal: string; state: 'planned' | 'active' | 'closed'; starts_at: string | null; ends_at: string | null }
export interface Project {
  id: string; org_id: string; key: string; name: string; description: string; kind: string; open_count?: number;
  statuses: Status[]; sprints: Sprint[]; members: Member[]; sla: { priority: Priority; resolve_minutes: number }[];
}
export interface Org { id: string; name: string; slug: string; role: string }
