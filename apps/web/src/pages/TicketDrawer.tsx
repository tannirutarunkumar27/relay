import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, PHASES, PHASE_LABEL, type Phase, type Priority, type TicketDetail } from '../api';
import { dayKey, fmtShort, fmtStamp, humanDelta, isoToLocal, localToIso, nextAt, REMIND_LABEL } from '../lib/time';
import { useCategories, useData, useSession, useTickets } from '../store';
import { Button, Icon, useToast } from '../ui';
import CategoryPicker from '../ui/CategoryPicker';

import { REMINDER_OPTIONS as REMINDERS } from './NewTicket';
const LOW_SIGNAL = new Set(['remindBefore', 'linkUrl', 'description']);

function linkify(text: string): ReactNode[] {
  return text.split(/(https?:\/\/[^\s]+)/g).map((part, i) =>
    /^https?:\/\//.test(part) ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>{part}</a> : <Fragment key={i}>{part}</Fragment>);
}

const FIELD_NAME: Record<string, string> = { title: 'Title', description: 'Notes', priority: 'Priority', category: 'Category', dueAt: 'Deadline', remindBefore: 'Reminders', linkUrl: 'Link' };
const cap = (v: unknown) => (typeof v === 'string' ? v[0].toUpperCase() + v.slice(1) : String(v));
function showValue(key: string, v: unknown, tz: string): string {
  if (v === null || v === undefined || v === '') return 'none';
  if (key === 'dueAt') return fmtShort(String(v), tz);
  if (key === 'remindBefore') return (v as number[]).length ? [...(v as number[])].sort((a, b) => b - a).map(REMIND_LABEL).join(', ') : 'none';
  if (key === 'priority') return cap(v);
  if (key === 'description') return v ? 'edited' : 'empty';
  return String(v);
}
/** Plain-English history line(s) for one activity row. */
function describe(a: TicketDetail['activity'][number], tz: string): string[] {
  const c = a.changes ?? {};
  if (a.action === 'created') return ['Created the ticket'];
  if (a.action === 'commented') return ['Added a comment'];
  if (a.action === 'missed') return ['Deadline missed'];
  if (a.action === 'restored') return ['Restored after delete'];
  if (a.action === 'snoozed') return [`Snoozed for ${c.minutes} minutes`];
  if (a.action === 'phase') return [`Status: ${PHASE_LABEL[c.phase.from as Phase] ?? '…'} to ${PHASE_LABEL[c.phase.to as Phase]}`];
  return Object.keys(c).filter((k) => k !== 'categoryId' && k !== 'version').map((k) =>
    k === 'description' ? 'Notes edited' : `${FIELD_NAME[k] ?? k}: ${showValue(k, c[k].from, tz)} to ${showValue(k, c[k].to, tz)}`);
}
const isLowSignal = (a: TicketDetail['activity'][number]) => a.action === 'updated' && Object.keys(a.changes ?? {}).every((k) => LOW_SIGNAL.has(k));

export default function TicketDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const { user } = useSession();
  const tz = user!.timezone;
  const toast = useToast();
  const { reload: reloadList, remove } = useTickets();
  const { categories } = useCategories();
  const q = useData((signal) => api<TicketDetail>(`/tickets/${id}`, { signal }), [id], { every: 15_000 });
  const d = q.data;
  const [conflict, setConflict] = useState<Record<string, unknown> | null>(null);
  const [title, setTitle] = useState('');
  const [desc, setDesc] = useState('');
  const [editDesc, setEditDesc] = useState(false);
  const [dueLocal, setDueLocal] = useState('');
  const [comment, setComment] = useState('');
  const [newItem, setNewItem] = useState('');
  const [link, setLink] = useState('');
  const [remindSet, setRemindSet] = useState<number[] | null>(null);
  const [remindSaved, setRemindSaved] = useState(false);
  const [showAll, setShowAll] = useState(() => localStorage.getItem('relay.showAllChanges') === '1');
  const remindTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const bodyRef = useRef<HTMLDivElement>(null);
  const dueRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!d) return;
    setTitle(d.title); if (!editDesc) setDesc(d.description);
    setDueLocal(d.due_at ? isoToLocal(d.due_at, tz) : ''); setLink(d.link_url ?? '');
  }, [d?.version, d?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal')) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const refresh = useCallback(() => { void q.reload(true); void reloadList(true); }, [q, reloadList]);

  const save = async (patch: Record<string, unknown>, force = false) => {
    if (!d) return;
    try {
      const version = force ? (await api<TicketDetail>(`/tickets/${id}`)).version : d.version;
      await api(`/tickets/${id}`, { method: 'PATCH', body: { ...patch, version } });
      setConflict(null); refresh();
    } catch (e) {
      if ((e as ApiError).status === 409) setConflict(patch);
      else toast((e as ApiError).message, 'error');
      refresh();
    }
  };
  const run = async (fn: () => Promise<unknown>) => { try { await fn(); refresh(); } catch (e) { toast((e as ApiError).message, 'error'); } };

  /** Reminder chips edit a local set and save once, about a second after the last tap, so the history gets one entry. */
  const toggleRemind = (m: number) => {
    if (!d) return;
    const cur = remindSet ?? d.remind_before;
    const next = cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m];
    setRemindSet(next); setRemindSaved(false);
    clearTimeout(remindTimer.current);
    remindTimer.current = setTimeout(async () => {
      const same = [...next].sort().join() === [...d.remind_before].sort().join();
      if (!same) { await save({ remindBefore: next }); setRemindSaved(true); setTimeout(() => setRemindSaved(false), 2000); }
      setRemindSet(null);
    }, 1000);
  };
  useEffect(() => () => clearTimeout(remindTimer.current), []);

  const setDuePreset = (iso: string | null) => { setDueLocal(iso ? isoToLocal(iso, tz) : ''); void save({ dueAt: iso }); };
  const tomorrowAt = (h: number) => localToIso(`${dayKey(Date.now() + 86400000, tz)}T${String(h).padStart(2, '0')}:00`, tz);

  if (!d) return (<><div className="scrim" onClick={onClose} /><aside className="drawer"><div className="drawer-head"><div className="grow" /><Button variant="quiet" icon onClick={onClose} aria-label="Close"><Icon name="x" /></Button></div>
    <div className="drawer-body empty">{q.error ? q.error.message : 'Loading…'}</div></aside></>);

  const active = d.phase === 'open' || d.phase === 'in_progress';
  const pct = d.checklist.length ? (100 * d.checklist.filter((c) => c.done).length) / d.checklist.length : 0;
  const hiddenCount = d.activity.filter((a) => a.action !== 'commented' && isLowSignal(a)).length;
  const feed = [
    ...d.comments.map((c) => ({ kind: 'c' as const, at: c.created_at, who: c.author_name ?? 'You', lines: [c.body], key: `c${c.id}` })),
    ...d.activity.filter((a) => a.action !== 'commented' && (showAll || !isLowSignal(a))).map((a) => ({ kind: 'e' as const, at: a.created_at, who: 'You', lines: describe(a, tz), key: `a${a.id}` })),
  ].filter((f) => f.lines.length).sort((a, b) => b.at.localeCompare(a.at));
  const reminderValue = remindSet ?? d.remind_before;

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={`${d.key} ${d.title}`}>
        <div className="drawer-head">
          <button className="icon-btn only-phone" onClick={onClose} aria-label="Back"><Icon name="back" /></button>
          <span className="chip">{d.key}</span><div className="grow" />
          <Button variant="quiet" small className="hide-sm" onClick={() => { void navigator.clipboard?.writeText(`${location.origin}/?ticket=${d.id}`); toast('Link copied'); }}><Icon name="copy" />Copy link</Button>
          <Button variant="quiet" small danger onClick={async () => { if (await remove(d)) onClose(); }} aria-label={`Delete ${d.key}`}><Icon name="trash" /><span className="hide-sm">Delete</span></Button>
          <Button variant="quiet" icon small className="only-desktop-flex" onClick={onClose} aria-label="Close"><Icon name="x" /></Button>
        </div>
        <div className="drawer-body" ref={bodyRef}>
          {conflict && (
            <div className="conflict" role="alert"><span className="grow">This ticket changed somewhere else.</span>
              <Button small onClick={() => { setConflict(null); refresh(); }}>Load latest</Button>
              <Button small variant="primary" onClick={() => save(conflict, true)}>Keep my change</Button></div>
          )}

          <textarea className="title-input" rows={1} value={title} aria-label="Title" onChange={(e) => setTitle(e.target.value)}
            ref={(el) => { if (el) { el.style.height = '0px'; el.style.height = `${el.scrollHeight}px`; } }}
            onBlur={() => title.trim() && title !== d.title && save({ title: title.trim() })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} />

          {active && d.due_at && new Date(d.due_at).getTime() < Date.now() && (
            <div className="missed-pill" role="alert">
              <Icon name="alert" />
              <div className="grow"><b>Missed</b>, {humanDelta(new Date(d.due_at).getTime() - Date.now())}. The deadline passed before this was finished.</div>
              <div className="row wrap">
                <Button small variant="go" onClick={() => save({ phase: 'done' })}>Mark done</Button>
                <Button small onClick={() => save({ phase: 'closed' })}>Close</Button>
                <Button small onClick={() => { dueRef.current?.scrollIntoView({ block: 'center' }); dueRef.current?.focus(); }}>New deadline</Button>
              </div>
            </div>
          )}

          <div className="stepper" role="group" aria-label="Phase">
            {PHASES.map((p) => <button key={p} className={`step ${d.phase === p ? 'on' : ''}`} data-phase={p} aria-pressed={d.phase === p} onClick={() => d.phase !== p && save({ phase: p })}>
              {d.phase === p && (p === 'done' || p === 'closed') && <Icon name="check" />}{PHASE_LABEL[p]}</button>)}
          </div>

          <section>
            <div className="section-title"><Icon name="clock" />Deadline</div>
            <div className="row wrap" style={{ gap: 8 }}>
              <input ref={dueRef} className="input" style={{ width: 'auto', flex: '1 1 220px' }} type="datetime-local" value={dueLocal} aria-label="Deadline date and time"
                onChange={(e) => setDueLocal(e.target.value)}
                onBlur={() => { const iso = dueLocal ? localToIso(dueLocal, tz) : null; if (iso !== (d.due_at ? new Date(d.due_at).toISOString() : null)) void save({ dueAt: iso }); }} />
              {d.due_at && <Button variant="quiet" small onClick={() => setDuePreset(null)}>Clear</Button>}
            </div>
            <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
              <button className="chip" onClick={() => setDuePreset(new Date(Date.now() + 3600_000).toISOString())}>In 1 hour</button>
              <button className="chip" onClick={() => setDuePreset(nextAt(21, 0, Date.now(), tz))}>Tonight, 9 PM</button>
              <button className="chip" onClick={() => setDuePreset(tomorrowAt(9))}>Tomorrow, 9 AM</button>
              <button className="chip" onClick={() => setDuePreset(tomorrowAt(10))}>Tomorrow, 10 AM</button>
            </div>
          </section>

          {d.due_at && active && (
            <section>
              <div className="section-title"><Icon name="bell" />Remind me{remindSaved && <span className="saved-tick" role="status"><Icon name="check" style={{ width: 14, height: 14 }} />Saved</span>}</div>
              <div className="row wrap" style={{ gap: 8 }}>
                {REMINDERS.map(([m, label]) => {
                  const on = reminderValue.includes(m);
                  return <button key={m} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => toggleRemind(m)}>{label}</button>;
                })}
              </div>
              {!user!.reminder_email && <div className="subtle" style={{ fontSize: 13, marginTop: 8 }}>Add your email in Settings to also get these by email.</div>}
            </section>
          )}

          <div className="field"><span className="label">Category</span><CategoryPicker value={d.category_id} onChange={(cid) => cid !== d.category_id && save({ categoryId: cid })} /></div>
          <div className="field"><span className="label">Priority</span>
            <div className="seg" role="radiogroup" aria-label="Priority">
              {(['low', 'medium', 'high', 'urgent'] as Priority[]).map((p) => <button key={p} role="radio" aria-checked={d.priority === p} className={`seg-opt ${d.priority === p ? 'on' : ''}`} onClick={() => d.priority !== p && save({ priority: p })}>{p[0].toUpperCase() + p.slice(1)}</button>)}
            </div></div>

          <div className="field"><label htmlFor="lnk">Link</label>
            <div className="row"><input id="lnk" className="input" placeholder="https://www.irctc.co.in" value={link} onChange={(e) => setLink(e.target.value)}
              onBlur={() => { const v = link.trim() || null; if (v !== d.link_url) void save({ linkUrl: v }); }} />
              {d.link_url && <a className="btn btn-icon" href={d.link_url} target="_blank" rel="noopener noreferrer" aria-label="Open link"><Icon name="link" /></a>}</div></div>

          <section>
            <div className="section-title">Notes</div>
            {editDesc ? (
              <div className="col"><textarea className="textarea" autoFocus value={desc} onChange={(e) => setDesc(e.target.value)} aria-label="Notes" />
                <div className="row"><Button variant="primary" small onClick={() => { setEditDesc(false); if (desc !== d.description) void save({ description: desc }); }}>Save notes</Button>
                  <Button variant="quiet" small onClick={() => { setEditDesc(false); setDesc(d.description); }}>Cancel</Button></div></div>
            ) : (
              <div className="desc-view" role="button" tabIndex={0} onClick={() => setEditDesc(true)} onKeyDown={(e) => e.key === 'Enter' && setEditDesc(true)}>
                {d.description ? linkify(d.description) : <span className="subtle">Add details: passenger names, form numbers, anything you need on the day.</span>}</div>
            )}
          </section>

          <section>
            <div className="section-title"><Icon name="check" />Checklist {d.checklist.length > 0 && <span className="subtle" style={{ fontWeight: 400 }}>{d.checklist.filter((c) => c.done).length} of {d.checklist.length}</span>}</div>
            {d.checklist.length > 0 && <div className="progress" style={{ marginBottom: 6 }}><div style={{ width: `${pct}%` }} /></div>}
            {d.checklist.map((c) => (
              <div key={c.id} className={`check ${c.done ? 'done' : ''}`}>
                <input type="checkbox" checked={c.done} aria-label={c.text} onChange={(e) => run(() => api(`/tickets/${id}/checklist/${c.id}`, { method: 'PATCH', body: { done: e.target.checked } }))} />
                <span className="grow">{c.text}</span>
                <Button variant="quiet" icon small aria-label={`Remove ${c.text}`} onClick={() => run(() => api(`/tickets/${id}/checklist/${c.id}`, { method: 'DELETE' }))}><Icon name="x" /></Button>
              </div>
            ))}
            <form className="row" style={{ marginTop: 10 }} onSubmit={(e) => { e.preventDefault(); if (newItem.trim()) { const t = newItem.trim(); setNewItem(''); void run(() => api(`/tickets/${id}/checklist`, { method: 'POST', body: { text: t } })); } }}>
              <input className="input" placeholder="Add a step" value={newItem} onChange={(e) => setNewItem(e.target.value)} aria-label="New checklist step" />
              <Button type="submit" disabled={!newItem.trim()}>Add</Button>
            </form>
          </section>

          {active && d.due_at && new Date(d.due_at).getTime() <= Date.now() + 3600_000 && (
            <section><div className="section-title"><Icon name="snooze" />Remind me again</div>
              <div className="row wrap" style={{ gap: 8 }}>{[5, 10, 30].map((m) => <button key={m} className="chip" onClick={() => run(async () => { await api(`/tickets/${id}/snooze`, { method: 'POST', body: { minutes: m } }); toast(`I'll remind you in ${m} minutes`); })}>In {m} min</button>)}</div></section>
          )}

          <section>
            <div className="section-title"><Icon name="comment" />Updates</div>
            <form className="col" onSubmit={(e) => { e.preventDefault(); if (comment.trim()) { const body = comment.trim(); setComment(''); void run(() => api(`/tickets/${id}/comments`, { method: 'POST', body: { body } })); } }}>
              <textarea className="textarea" style={{ minHeight: 72 }} placeholder="Write an update, e.g. payment failed, retrying at 10:05" value={comment}
                onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) (e.target as HTMLTextAreaElement).form?.requestSubmit(); }} aria-label="Update" />
              <div><Button type="submit" variant="primary" small disabled={!comment.trim()}>Post update</Button></div>
            </form>
            {hiddenCount > 0 || showAll ? (
              <label className="switch" style={{ marginTop: 14 }}><input type="checkbox" checked={showAll} onChange={(e) => { setShowAll(e.target.checked); localStorage.setItem('relay.showAllChanges', e.target.checked ? '1' : '0'); }} /><span className="track" aria-hidden /><span>Show all changes{!showAll && hiddenCount > 0 ? ` (${hiddenCount} hidden)` : ''}</span></label>
            ) : null}
            <div className="timeline" style={{ marginTop: 16 }}>
              {feed.map((f) => (
                <div className="tl" key={f.key}>
                  <div className="tl-dot" aria-hidden>{f.kind === 'c' ? <Icon name="comment" style={{ width: 14, height: 14 }} /> : <Icon name="clock" style={{ width: 14, height: 14 }} />}</div>
                  <div className="tl-body">
                    {f.kind === 'c' ? <><span className="who">{f.who}</span><span className="when">{fmtStamp(f.at, tz)}</span><div className="tl-comment">{linkify(f.lines[0])}</div></>
                      : <div className="tl-event">{f.lines.map((l, i) => <div key={i}>{l}</div>)}<span className="when">{fmtStamp(f.at, tz)}</span></div>}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </aside>
    </>
  );
}
