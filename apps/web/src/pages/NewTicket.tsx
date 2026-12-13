import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Priority } from '../api';
import { dayKey, fmtDayTime, guessCategory, isoToLocal, localToIso, nextAt, parseQuick } from '../lib/time';
import { useCategories, useSession, useTickets } from '../store';
import { Button, Icon, Sheet, useNow, useToast } from '../ui';
import CategoryPicker from '../ui/CategoryPicker';

interface Template { id: string; label: string; title: string; slug: string; priority: Priority; checklist: string[]; remindBefore?: number[]; at?: [number, number] }
const TEMPLATES: Template[] = [
  { id: 'tatkal-ac', label: 'Tatkal AC, 10:00', title: 'Book Tatkal AC ticket', slug: 'travel', priority: 'high', at: [10, 0], remindBefore: [1440, 60, 10, 5, 0], checklist: ['IRCTC login ready', 'Passenger list saved', 'UPI or card ready'] },
  { id: 'tatkal-sl', label: 'Tatkal Sleeper, 11:00', title: 'Book Tatkal Sleeper ticket', slug: 'travel', priority: 'high', at: [11, 0], remindBefore: [1440, 60, 10, 5, 0], checklist: ['IRCTC login ready', 'Passenger list saved', 'UPI or card ready'] },
  { id: 'form', label: 'Submit a form', title: 'Submit form', slug: 'government', priority: 'medium', checklist: ['Documents scanned', 'Fee ready'] },
  { id: 'bill', label: 'Pay a bill', title: 'Pay bill', slug: 'payment', priority: 'medium', checklist: [] },
];
export const REMINDER_OPTIONS: [number, string][] = [[1440, '1 day before'], [180, '3 hours'], [60, '1 hour'], [10, '10 min'], [5, '5 min'], [0, 'At the time']];

export default function NewTicket({ onClose }: { onClose: () => void }) {
  const { user } = useSession();
  const tz = user!.timezone;
  const { create } = useTickets();
  const { categories } = useCategories();
  const toast = useToast();
  const nav = useNavigate();
  const now = useNow(30_000);

  const [title, setTitle] = useState('');
  const [tpl, setTpl] = useState<Template | null>(null);
  const [date, setDate] = useState('');      // YYYY-MM-DD in the user's zone
  const [time, setTime] = useState('');      // HH:mm
  const [noDeadline, setNoDeadline] = useState(false);
  const [autoOff, setAutoOff] = useState(false); // user undid the date understood from the title
  const [catId, setCatId] = useState('');
  const [priority, setPriority] = useState<Priority>('medium');
  const [priTouched, setPriTouched] = useState(false);
  const [remind, setRemind] = useState<number[] | null>(null);
  const [notes, setNotes] = useState('');
  const [link, setLink] = useState('');
  const [steps, setSteps] = useState<string[]>([]);
  const [step, setStep] = useState('');
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(() => parseQuick(title, now, tz), [title, now, tz]);
  const manualDue = date ? localToIso(`${date}T${time || '09:00'}`, tz) : null;
  const autoDue = !manualDue && !autoOff && !noDeadline ? parsed.dueAt ?? (tpl?.at ? nextAt(tpl.at[0], tpl.at[1], now, tz) : null) : null;
  const dueAt = noDeadline ? null : manualDue ?? autoDue;
  const guessedSlug = tpl?.slug ?? guessCategory(title);
  const guessed = categories.find((c) => c.slug === guessedSlug) ?? categories.find((c) => c.slug === 'other');
  const effectiveCat = catId || guessed?.id || '';
  const effectivePriority = priTouched ? priority : tpl?.priority ?? priority;
  const reminders = remind ?? tpl?.remindBefore ?? [1440, 60, 10, 0];
  const cleanTitle = (!manualDue && !autoOff && parsed.dueAt ? parsed.title : title).trim();
  const past = dueAt !== null && new Date(dueAt).getTime() < now;

  const setDue = (iso: string | null) => {
    if (!iso) return;
    const l = isoToLocal(iso, tz);
    setDate(l.slice(0, 10)); setTime(l.slice(11, 16)); setNoDeadline(false);
  };
  const tomorrow = (h: number) => localToIso(`${dayKey(now + 86400000, tz)}T${String(h).padStart(2, '0')}:00`, tz);
  const pickTpl = (t: Template) => { if (tpl?.id === t.id) { setTpl(null); return; } setTpl(t); if (!title.trim()) setTitle(t.title); setSteps(t.checklist); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!cleanTitle || busy) return;
    setBusy(true);
    try {
      const t = await create({
        title: cleanTitle, categoryId: effectiveCat || undefined, dueAt, priority: effectivePriority, description: notes.trim(),
        linkUrl: link.trim() || null, checklist: steps, remindBefore: dueAt ? reminders : [],
      });
      onClose();
      toast(`Created ${t.key}`, 'info', { label: 'Open', run: () => nav(`?ticket=${t.id}`) });
    } catch (err) { toast((err as Error).message, 'error'); }
    finally { setBusy(false); }
  };

  return (
    <Sheet title="New ticket" onClose={onClose} full footer={
      <>
        <div className="grow subtle foot-summary" aria-live="polite">{dueAt ? <><Icon name="clock" /> {fmtDayTime(dueAt, tz)}</> : 'No deadline'}</div>
        <Button variant="primary" type="submit" form="new-ticket" disabled={busy || !cleanTitle}>{busy ? 'Saving…' : 'Save ticket'}</Button>
      </>
    }>
      <form id="new-ticket" className="form" onSubmit={submit}>
        <div className="field">
          <span className="label">Start from a template</span>
          <div className="row wrap" style={{ gap: 8 }} role="group" aria-label="Templates">
            {TEMPLATES.map((t) => <button type="button" key={t.id} className={`chip ${tpl?.id === t.id ? 'on' : ''}`} aria-pressed={tpl?.id === t.id} onClick={() => pickTpl(t)}>{t.label}</button>)}
          </div>
        </div>

        <div className="field">
          <label htmlFor="nt-title">Title</label>
          <input id="nt-title" className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="What is the deadline for? e.g. Book Tatkal AC tomorrow 10am" required maxLength={200} />
          {!manualDue && !autoOff && parsed.dueAt && (
            <div className="understood" aria-live="polite"><Icon name="clock" />Deadline set to {fmtDayTime(parsed.dueAt, tz)} from your title.
              <button type="button" className="linklike" onClick={() => setAutoOff(true)}>Undo</button></div>
          )}
        </div>

        <fieldset className="field fieldset">
          <legend className="label">Deadline</legend>
          {noDeadline ? <div className="subtle">This ticket has no date or time.</div> : (
            <div className="grid-2">
              <div className="field"><label htmlFor="nt-date">Date</label><input id="nt-date" className="input" type="date" value={date || (dueAt ? isoToLocal(dueAt, tz).slice(0, 10) : '')} onChange={(e) => { setDate(e.target.value); if (!time) setTime(dueAt ? isoToLocal(dueAt, tz).slice(11, 16) : '09:00'); }} /></div>
              <div className="field"><label htmlFor="nt-time">Time</label><input id="nt-time" className="input" type="time" value={time || (dueAt ? isoToLocal(dueAt, tz).slice(11, 16) : '')} onChange={(e) => { setTime(e.target.value); if (!date && dueAt) setDate(isoToLocal(dueAt, tz).slice(0, 10)); }} /></div>
            </div>
          )}
          {!noDeadline && (
            <div className="row wrap" style={{ gap: 8 }}>
              <button type="button" className="chip" onClick={() => setDue(new Date(now + 3600_000).toISOString())}>In 1 hour</button>
              <button type="button" className="chip" onClick={() => setDue(nextAt(21, 0, now, tz))}>Tonight, 9 PM</button>
              <button type="button" className="chip" onClick={() => setDue(tomorrow(9))}>Tomorrow, 9 AM</button>
              <button type="button" className="chip" onClick={() => setDue(tomorrow(10))}>Tomorrow, 10 AM</button>
            </div>
          )}
          {past && <div className="error" role="alert">That time has already passed. The ticket will show as Missed right away.</div>}
          <label className="switch"><input type="checkbox" checked={noDeadline} onChange={(e) => { setNoDeadline(e.target.checked); if (e.target.checked) { setDate(''); setTime(''); } }} /><span className="track" aria-hidden /><span>No deadline</span></label>
        </fieldset>

        <div className="field"><span className="label">Category</span><CategoryPicker value={effectiveCat} onChange={setCatId} /></div>

        <div className="field"><span className="label">Priority</span>
          <div className="seg" role="radiogroup" aria-label="Priority">
            {(['low', 'medium', 'high', 'urgent'] as const).map((p) => <button type="button" key={p} role="radio" aria-checked={effectivePriority === p} className={`seg-opt ${effectivePriority === p ? 'on' : ''}`} onClick={() => { setPriority(p); setPriTouched(true); }}>{p[0].toUpperCase() + p.slice(1)}</button>)}
          </div></div>

        {dueAt && (
          <div className="field"><span className="label">Remind me</span>
            <div className="row wrap" style={{ gap: 8 }}>
              {REMINDER_OPTIONS.map(([m, label]) => {
                const on = reminders.includes(m);
                return <button type="button" key={m} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => setRemind(on ? reminders.filter((x) => x !== m) : [...reminders, m])}>{label}</button>;
              })}
            </div></div>
        )}

        <div className="field"><label htmlFor="nt-notes">Notes</label><textarea id="nt-notes" className="textarea" style={{ minHeight: 84 }} placeholder="Passenger names, form numbers, anything you need on the day" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <div className="field"><label htmlFor="nt-link">Link</label><input id="nt-link" className="input" inputMode="url" placeholder="https://www.irctc.co.in" value={link} onChange={(e) => setLink(e.target.value)} /></div>

        <div className="field"><span className="label">Checklist</span>
          {steps.map((s, i) => (
            <div className="check" key={`${s}${i}`}><span className="grow">{s}</span><button type="button" className="icon-btn" aria-label={`Remove ${s}`} onClick={() => setSteps(steps.filter((_, j) => j !== i))}><Icon name="x" /></button></div>
          ))}
          <div className="row"><input className="input" value={step} onChange={(e) => setStep(e.target.value)} placeholder="Add a step" aria-label="New checklist step"
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (step.trim()) { setSteps([...steps, step.trim()]); setStep(''); } } }} />
            <Button type="button" disabled={!step.trim()} onClick={() => { setSteps([...steps, step.trim()]); setStep(''); }}>Add</Button></div>
        </div>
      </form>
    </Sheet>
  );
}
