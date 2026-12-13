import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { CATEGORIES, CATEGORY_LABEL, type Category, type Priority } from '../api';
import { guessCategory, fmtDayTime, isoToLocal, localToIso, nextAt, parseQuick } from '../lib/time';
import { useSession, useTickets } from '../store';
import { Button, CategoryIcon, Icon, useNow, useToast } from '../ui';

interface Template { id: string; label: string; title: string; category: Category; priority: Priority; checklist: string[]; remindBefore?: number[]; at?: [number, number] }
const TEMPLATES: Template[] = [
  { id: 'tatkal-ac', label: 'Tatkal AC, 10:00', title: 'Book Tatkal AC ticket', category: 'travel', priority: 'high', at: [10, 0], remindBefore: [1440, 60, 10, 5, 0], checklist: ['IRCTC login ready', 'Passenger list saved', 'UPI or card ready'] },
  { id: 'tatkal-sl', label: 'Tatkal Sleeper, 11:00', title: 'Book Tatkal Sleeper ticket', category: 'travel', priority: 'high', at: [11, 0], remindBefore: [1440, 60, 10, 5, 0], checklist: ['IRCTC login ready', 'Passenger list saved', 'UPI or card ready'] },
  { id: 'form', label: 'Submit a form', title: 'Submit form', category: 'government', priority: 'medium', checklist: ['Documents scanned', 'Fee ready'] },
  { id: 'bill', label: 'Pay a bill', title: 'Pay bill', category: 'payment', priority: 'medium', checklist: [] },
];

export default function QuickAdd({ autoFocus, onCreated, compact }: { autoFocus?: boolean; onCreated?: () => void; compact?: boolean }) {
  const { user } = useSession();
  const tz = user!.timezone;
  const { create } = useTickets();
  const toast = useToast();
  const nav = useNavigate();
  const now = useNow(30_000);
  const [text, setText] = useState('');
  const [tpl, setTpl] = useState<Template | null>(null);
  const [busy, setBusy] = useState(false);
  const [more, setMore] = useState(false);
  const [dueLocal, setDueLocal] = useState('');
  const [catPick, setCatPick] = useState<Category | ''>('');
  const [priPick, setPriPick] = useState<Priority | ''>('');
  const [link, setLink] = useState('');
  const [notes, setNotes] = useState('');
  const [remind, setRemind] = useState<number[] | null>(null);

  const parsed = useMemo(() => parseQuick(text, now, tz), [text, now, tz]);
  const dueAt = dueLocal ? localToIso(dueLocal, tz) : parsed.dueAt ?? (tpl?.at ? nextAt(tpl.at[0], tpl.at[1], now, tz) : undefined);
  const category: Category = catPick || tpl?.category || (guessCategory(text) as Category);
  const priority: Priority = priPick || tpl?.priority || 'medium';
  const reminders = remind ?? tpl?.remindBefore ?? [1440, 60, 10, 0];

  const pick = (t: Template) => { setTpl(t); if (!text.trim()) setText(t.title); };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!parsed.title) return;
    setBusy(true);
    try {
      const t = await create({
        title: parsed.title, category, dueAt: dueAt ?? null, priority, description: notes.trim(), linkUrl: link.trim() || null,
        checklist: tpl?.checklist ?? [], remindBefore: reminders,
      });
      setText(''); setTpl(null); setDueLocal(''); setCatPick(''); setPriPick(''); setLink(''); setNotes(''); setRemind(null); setMore(false); onCreated?.();
      toast(`Created ${t.key}`, 'info', { label: 'Open', run: () => nav(`?ticket=${t.id}`) });
    } catch (err) { toast((err as Error).message, 'error'); }
    finally { setBusy(false); }
  };

  return (
    <form className="quick" onSubmit={submit} style={compact ? { boxShadow: 'none', border: 0, padding: 0, marginBottom: 0 } : undefined}>
      <div className="quick-bar">
        <input value={text} onChange={(e) => setText(e.target.value)} autoFocus={autoFocus} aria-label="New ticket"
          placeholder="Add a ticket, e.g. Pay bill 6pm" />
        <Button variant="primary" type="submit" disabled={busy || !parsed.title} aria-label="Add ticket"><Icon name="plus" /><span className="hide-sm">Add</span></Button>
      </div>
      {(text.trim() || tpl) && (
        <div className="quick-hint" aria-live="polite">
          {dueAt ? <span className="chip on"><Icon name="clock" />{fmtDayTime(dueAt, tz)}</span> : <span className="chip">No deadline</span>}
          <span className="chip"><CategoryIcon c={category} />{CATEGORY_LABEL[category]}</span>
          {tpl && tpl.checklist.length > 0 && <span className="chip"><Icon name="check" />{tpl.checklist.length} checklist items</span>}
        </div>
      )}
      {more && (
        <div className="quick-more">
          <div className="field"><label htmlFor="qd">Deadline</label>
            <input id="qd" className="input" type="datetime-local" value={dueLocal || (dueAt ? isoToLocal(dueAt, tz) : '')} onChange={(e) => setDueLocal(e.target.value)} /></div>
          <div className="grid-2">
            <div className="field"><label htmlFor="qc">Category</label>
              <select id="qc" className="select" value={category} onChange={(e) => setCatPick(e.target.value as Category)}>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></div>
            <div className="field"><label htmlFor="qp">Priority</label>
              <select id="qp" className="select" value={priority} onChange={(e) => setPriPick(e.target.value as Priority)}>{(['urgent', 'high', 'medium', 'low'] as const).map((p) => <option key={p} value={p}>{p[0].toUpperCase() + p.slice(1)}</option>)}</select></div>
          </div>
          <div className="field"><label htmlFor="ql">Link</label><input id="ql" className="input" placeholder="https://www.irctc.co.in" value={link} onChange={(e) => setLink(e.target.value)} /></div>
          <div className="field"><label htmlFor="qn">Notes</label><textarea id="qn" className="textarea" style={{ minHeight: 80 }} placeholder="Passenger names, form numbers, anything you need on the day" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          {dueAt && (
            <div className="field"><span className="label">Remind me</span>
              <div className="row wrap" style={{ gap: 8 }}>
                {([[1440, '1 day before'], [180, '3 hours'], [60, '1 hour'], [10, '10 min'], [5, '5 min'], [0, 'At the time']] as [number, string][]).map(([m, label]) => {
                  const on = reminders.includes(m);
                  return <button type="button" key={m} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setRemind(on ? reminders.filter((x) => x !== m) : [...reminders, m])}>{label}</button>;
                })}
              </div></div>
          )}
        </div>
      )}
      <div className="quick-templates" role="group" aria-label="Templates">
        {TEMPLATES.map((t) => (
          <button type="button" key={t.id} className={`chip ${tpl?.id === t.id ? 'on' : ''}`} onClick={() => (tpl?.id === t.id ? setTpl(null) : pick(t))}>{t.label}</button>
        ))}
        <button type="button" className="chip" aria-expanded={more} onClick={() => setMore(!more)} style={{ marginLeft: 'auto' }}>{more ? 'Fewer details' : 'More details'}</button>
      </div>
    </form>
  );
}
