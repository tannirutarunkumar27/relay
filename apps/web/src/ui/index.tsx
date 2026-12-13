import { createContext, useCallback, useContext, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { PHASES, PHASE_LABEL, type Phase } from '../api';
import { parts } from '../lib/time';

/* ---------- Icons ---------- */
const PATHS: Record<string, string> = {
  plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1-1"/>',
  comment: '<path d="M4 5h16v11H9l-5 4V5z"/>', trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>',
  focus: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>', board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="10" rx="1.5"/><rect x="17" y="4" width="4" height="13" rx="1.5"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01"/>', gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-5.5 6.5-5.5s6.5 2 6.5 5.5M17 5a3.5 3.5 0 0 1 0 7M21.5 20c0-2.6-1.7-4.3-4-5"/>',
  out: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>', sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>', bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2zM10 21h4"/>', flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  play: '<path d="M7 4.5l12 7.5-12 7.5v-15z"/>', snooze: '<path d="M5 6h6L5 12h6M13 12h6l-6 6h6"/>', copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  train: '<rect x="5" y="3" width="14" height="14" rx="3"/><path d="M5 11h14M9 21l2-4M15 21l-2-4"/><circle cx="9" cy="14" r=".7"/><circle cx="15" cy="14" r=".7"/>',
  government: '<path d="M3 21h18M5 21V10M9.5 21V10M14.5 21V10M19 21V10M2 10l10-6 10 6"/>', payment: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M7 15h4"/>',
  exam: '<path d="M2 9l10-5 10 5-10 5-10-5zM6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5"/>', work: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18"/>',
  personal: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>', other: '<path d="M3 12V4h8l10 10-8 8L3 12z"/><circle cx="8" cy="8" r="1"/>',
  more: '<path d="M12 5h.01M12 12h.01M12 19h.01" stroke-width="3"/>', back: '<path d="M15 5l-7 7 7 7"/>', down: '<path d="M6 9l6 6 6-6"/>', pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>', palette: '<path d="M12 3a9 9 0 1 0 0 18c1.5 0 2-1 1.4-2-.7-1.2 0-2.5 1.4-2.5H17a4 4 0 0 0 4-4c0-5-4-9.5-9-9.5z"/><path d="M7.5 11h.01M10 7.5h.01M14.5 7.5h.01"/>', tag: '<path d="M3 12V4h8l10 10-8 8L3 12z"/><circle cx="8" cy="8" r="1"/>', up: '<path d="M6 15l6-6 6 6"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>', edit: '<path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/>', alert: '<path d="M12 5v8M12 18h.01"/>',
};
export function Icon({ name, ...rest }: { name: string } & React.SVGProps<SVGSVGElement>) {
  return <svg className="ico" viewBox="0 0 24 24" aria-hidden="true" dangerouslySetInnerHTML={{ __html: PATHS[name] ?? '' }} {...rest} />;
}

/* ---------- Category chip: always name + colour, never colour alone ---------- */
export function CatChip({ name, color, emoji, small }: { name: string; color: string; emoji?: string | null; small?: boolean }) {
  return <span className={`chip cat-chip ${small ? 'chip-sm' : ''}`} data-cat={color}>{emoji && <span aria-hidden>{emoji}</span>}<span className="truncate">{name}</span></span>;
}

/* ---------- Logo ---------- */
export const Logo = ({ size = 44 }: { size?: number }) => <img src="/icon.svg" alt="Relay" width={size} height={size} className="logo" />;

/* ---------- Buttons ---------- */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'go' | 'quiet'; small?: boolean; icon?: boolean; danger?: boolean };
export function Button({ variant = 'default', small, icon, danger, className = '', ...rest }: BtnProps) {
  const cls = ['btn', variant !== 'default' && `btn-${variant}`, small && 'btn-sm', icon && 'btn-icon', danger && 'btn-danger', className].filter(Boolean).join(' ');
  return <button className={cls} {...rest} />;
}

/* ---------- Phase dot (click toggles done) ---------- */
export function PhaseDot({ phase, missed, onClick, label }: { phase: Phase; missed?: boolean; onClick?: () => void; label: string }) {
  return (
    <button className="phase-btn" data-phase={missed ? 'missed' : phase} onClick={(e) => { e.stopPropagation(); onClick?.(); }} aria-label={label} title={label}>
      {(phase === 'done' || phase === 'closed') && <Icon name="check" style={{ width: 18, height: 18, strokeWidth: 3 }} />}
      {missed && <Icon name="alert" style={{ width: 20, height: 20, strokeWidth: 3 }} />}
    </button>
  );
}
export const phaseTitle = (p: Phase) => PHASE_LABEL[p];

/* ---------- Departure-board countdown ---------- */
const pad = (n: number) => String(n).padStart(2, '0');
export function FlipClock({ ms, size, showSeconds = true }: { ms: number; size?: 'big' | 'sm'; showSeconds?: boolean }) {
  const p = parts(ms);
  const units: [string, number][] = [];
  if (p.d > 0) units.push(['days', p.d]);
  units.push(['hours', p.h], ['min', p.m]);
  if (showSeconds && p.d === 0) units.push(['sec', p.s]);
  return (
    <div className={`flip ${size ?? ''} ${p.late ? 'is-late' : ''}`} role="timer" aria-label={`${p.late ? 'Late by' : 'Time left:'} ${p.d} days ${p.h} hours ${p.m} minutes`}>
      {units.map(([label, v], i) => (
        <div key={label} style={{ display: 'contents' }}>
          {i > 0 && <span className="flip-sep" aria-hidden>:</span>}
          <div className="flip-unit"><div className="flip-tile">{pad(v)}</div>{size !== 'sm' && <small>{label}</small>}</div>
        </div>
      ))}
    </div>
  );
}

/* ---------- Modal ---------- */
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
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
      <div className="scrim" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="row"><h2 className="grow" style={{ fontSize: '1.4rem' }}>{title}</h2><Button variant="quiet" icon small onClick={onClose} aria-label="Close"><Icon name="x" /></Button></div>
        {children}
      </div>
    </>
  );
}

/* ---------- Bottom sheet (phone) / centred dialog (desktop) ---------- */
export function Sheet({ title, onClose, children, footer, full }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; full?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', onKey, true);
    document.body.classList.add('no-scroll');
    ref.current?.focus();
    return () => { document.removeEventListener('keydown', onKey, true); document.body.classList.remove('no-scroll'); prev?.focus(); };
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className={`sheet ${full ? 'sheet-full' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="sheet-head">
          <h2 className="grow">{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="sheet-body">{children}</div>
        {footer && <div className="sheet-foot">{footer}</div>}
      </div>
    </>
  );
}

/* ---------- Status chip: shows the phase, opens a sheet to change it (replaces Start / Mark done buttons) ---------- */
export function StatusChip({ phase, missed, onChange, label }: { phase: Phase; missed?: boolean; onChange: (p: Phase) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const cls = missed ? 'late' : phase === 'done' || phase === 'closed' ? 'go' : phase === 'in_progress' ? 'on' : '';
  return (
    <>
      <button className={`chip status-chip ${cls}`} onClick={(e) => { e.stopPropagation(); setOpen(true); }} aria-label={`${label}: ${missed ? 'Missed' : PHASE_LABEL[phase]}. Change`} aria-haspopup="dialog">
        {missed ? 'Missed' : PHASE_LABEL[phase]}<Icon name="down" style={{ width: 14, height: 14 }} />
      </button>
      {open && (
        <Sheet title="Set status" onClose={() => setOpen(false)}>
          <div className="choice-list" role="radiogroup" aria-label="Status">
            {PHASES.map((p) => (
              <button key={p} role="radio" aria-checked={phase === p} className={`choice ${phase === p ? 'on' : ''}`} onClick={() => { setOpen(false); if (p !== phase) onChange(p); }}>
                <span className="grow">{PHASE_LABEL[p]}</span>{phase === p && <Icon name="check" />}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ---------- Row menu (three dots): Edit / Delete ---------- */
export function RowMenu({ label, onEdit, onDelete }: { label: string; onEdit: () => void; onDelete: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="icon-btn" aria-label={`More actions for ${label}`} aria-haspopup="dialog" onClick={(e) => { e.stopPropagation(); setOpen(true); }}><Icon name="more" /></button>
      {open && (
        <Sheet title={label} onClose={() => setOpen(false)}>
          <div className="choice-list">
            <button className="choice" onClick={() => { setOpen(false); onEdit(); }}><Icon name="edit" /><span className="grow">Edit</span></button>
            <button className="choice danger" onClick={() => { setOpen(false); onDelete(); }}><Icon name="trash" /><span className="grow">Delete</span></button>
          </div>
        </Sheet>
      )}
    </>
  );
}

/* ---------- Toasts ---------- */
type Toast = { id: number; kind: 'info' | 'error'; text: string; action?: { label: string; run: () => void } };
const ToastCtx = createContext<(text: string, kind?: Toast['kind'], action?: Toast['action']) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Toast['kind'] = 'info', action?: Toast['action']) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, kind, text, action }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), action ? 6000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast" data-kind={t.kind}><span>{t.text}</span>{t.action && <button onClick={t.action.run}>{t.action.label}</button>}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export function useClickOutside(ref: React.RefObject<HTMLElement | null>, onOut: () => void) {
  useEffect(() => {
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onOut(); };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [ref, onOut]);
}
export const useNow = (every = 1000) => {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), every); return () => clearInterval(t); }, [every]);
  return now;
};
