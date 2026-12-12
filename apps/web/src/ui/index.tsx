import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import type { Category, Priority, TicketType } from '../api';

/* ---------- Button ---------- */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'default' | 'primary' | 'ghost' | 'danger'; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: boolean;
};
export function Button({ variant = 'default', size = 'md', loading, icon, className = '', children, disabled, ...rest }: BtnProps) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, size !== 'md' && `btn-${size}`, icon && 'btn-icon', className].filter(Boolean).join(' ');
  return (
    <button className={cls} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
      {loading && <span className="spinner" aria-hidden />}
      {children}
    </button>
  );
}

export const Spinner = () => <span className="spinner" role="status" aria-label="Loading" />;
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>;

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children && <div>{children}</div>}{action}</div>;
}

/* ---------- Domain badges ---------- */
const PRIO_COLOR: Record<Priority, string> = {
  urgent: 'var(--color-priority-urgent)', high: 'var(--color-priority-high)',
  medium: 'var(--color-priority-medium)', low: 'var(--color-priority-low)',
};
const PRIO_BARS: Record<Priority, number> = { urgent: 3, high: 3, medium: 2, low: 1 };
export function PriorityIcon({ p, label }: { p: Priority; label?: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }} title={`Priority: ${p}`}>
      {p === 'urgent'
        ? <span className="type-icon" style={{ background: PRIO_COLOR.urgent, width: 14, height: 14 }} aria-hidden>!</span>
        : <span className="prio" aria-hidden>{[1, 2, 3].map((i) => <i key={i} style={i <= PRIO_BARS[p] ? { background: PRIO_COLOR[p] } : undefined} />)}</span>}
      {label ? <span style={{ textTransform: 'capitalize' }}>{p}</span> : <span className="sr-only">{p}</span>}
    </span>
  );
}

const TYPE_GLYPH: Record<TicketType, string> = { bug: 'B', story: 'S', task: 'T', epic: 'E', incident: 'I', request: 'R' };
export function TypeIcon({ t, label }: { t: TicketType; label?: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }} title={t}>
      <span className="type-icon" style={{ background: `var(--color-type-${t})` }} aria-hidden>{TYPE_GLYPH[t]}</span>
      {label ? <span style={{ textTransform: 'capitalize' }}>{t}</span> : <span className="sr-only">{t}</span>}
    </span>
  );
}

export const StatusDot = ({ cat }: { cat: Category }) => <span className="status-dot" data-cat={cat} aria-hidden />;
export function StatusBadge({ name, cat }: { name: string; cat: Category }) {
  return <span className="badge"><StatusDot cat={cat} />{name}</span>;
}

const AVATAR_HUES = ['#5b5bd6', '#e5484d', '#30a46c', '#f76b15', '#0090ff', '#8e4ec6', '#12a594', '#d6409f'];
export function Avatar({ name, size }: { name: string | null | undefined; size?: 'lg' }) {
  if (!name) return <span className={`avatar avatar-empty ${size ? 'avatar-' + size : ''}`} title="Unassigned">?</span>;
  const hue = AVATAR_HUES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_HUES.length];
  const initials = name.split(/\s+/).map((s) => s[0]).slice(0, 2).join('').toUpperCase();
  return <span className={`avatar ${size ? 'avatar-' + size : ''}`} style={{ background: hue }} title={name}>{initials}</span>;
}

/* ---------- Modal (focus trap + Escape) ---------- */
export function Modal({ title, onClose, children, footer, className = '' }: { title?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input, textarea, select, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'Tab' && ref.current) {
        const els = [...ref.current.querySelectorAll<HTMLElement>('input, textarea, select, button, [href]')].filter((el) => !el.hasAttribute('disabled'));
        if (!els.length) return;
        const [first, last] = [els[0], els[els.length - 1]];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); prev?.focus(); };
  }, [onClose]);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        {title && <div className="modal-header"><h2>{title}</h2><Button variant="ghost" icon onClick={onClose} aria-label="Close">✕</Button></div>}
        {children}
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </>
  );
}

/* ---------- Toasts ---------- */
type Toast = { id: number; kind: 'info' | 'error'; text: string };
const ToastCtx = createContext<(text: string, kind?: Toast['kind']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast" data-kind={t.kind}>{t.text}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------- Helpers ---------- */
export function timeAgo(iso: string | null | undefined) {
  if (!iso) return '';
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  const abs = Math.abs(s);
  const f = (n: number, u: string) => `${Math.round(n)}${u}`;
  const str = abs < 60 ? 'now' : abs < 3600 ? f(abs / 60, 'm') : abs < 86400 ? f(abs / 3600, 'h') : abs < 2592000 ? f(abs / 86400, 'd') : new Date(iso).toLocaleDateString();
  if (str === 'now' || str.includes('/')) return str;
  return s >= 0 ? `${str} ago` : `in ${str}`;
}

export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOut(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOut]);
}
