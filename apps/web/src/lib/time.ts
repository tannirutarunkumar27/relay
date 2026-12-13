import * as chrono from 'chrono-node';

/** Offset (minutes east of UTC) of `tz` at instant `ts`. */
export function tzOffsetMin(ts: number, tz: string): number {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(ts / 1000) * 1000) / 60000);
}

/** 'YYYY-MM-DDTHH:mm' wall-clock time in `tz` → ISO instant. */
export function localToIso(local: string, tz: string): string {
  const [d, t] = local.split('T');
  const [y, mo, da] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, da, h, mi);
  let ts = guess - tzOffsetMin(guess, tz) * 60000;
  ts = guess - tzOffsetMin(ts, tz) * 60000;
  return new Date(ts).toISOString();
}

/** ISO instant → 'YYYY-MM-DDTHH:mm' wall-clock time in `tz` (for <input type="datetime-local">). */
export function isoToLocal(iso: string, tz: string): string {
  const ts = new Date(iso).getTime();
  return new Date(ts + tzOffsetMin(ts, tz) * 60000).toISOString().slice(0, 16);
}

export const dayKey = (ts: number, tz: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ts));
const dayNum = (k: string) => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) / 86400000; };
export const dayDiff = (ts: number, now: number, tz: string) => dayNum(dayKey(ts, tz)) - dayNum(dayKey(now, tz));

export const fmtTime = (iso: string | number, tz: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso)).toUpperCase();
export const fmtDay = (iso: string | number, tz: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));
export const fmtDayTime = (iso: string, tz: string) => `${fmtDay(iso, tz)}, ${fmtTime(iso, tz)}`;
export const fmtStamp = (iso: string, tz: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(iso));

export function parts(ms: number) {
  const total = Math.floor(Math.abs(ms) / 1000);
  return { d: Math.floor(total / 86400), h: Math.floor((total % 86400) / 3600), m: Math.floor((total % 3600) / 60), s: total % 60, late: ms < 0 };
}

/** "in 3h 20m", "in 2 days", "2h 10m late". Two most significant units. */
export function humanDelta(ms: number) {
  const { d, h, m, late } = parts(ms);
  let s: string;
  if (d >= 2) s = `${d} days`;
  else if (d === 1) s = `1 day${h ? ` ${h}h` : ''}`;
  else if (h > 0) s = `${h}h${m ? ` ${m}m` : ''}`;
  else if (m > 0) s = `${m} min`;
  else s = 'under a minute';
  return late ? `${s} late` : `in ${s}`;
}

export type Bucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later';
export function bucketFor(dueMs: number, now: number, tz: string): Bucket {
  if (dueMs < now) return 'overdue';
  const dd = dayDiff(dueMs, now, tz);
  return dd <= 0 ? 'today' : dd === 1 ? 'tomorrow' : dd <= 7 ? 'week' : 'later';
}

const CATEGORY_HINTS: [RegExp, string][] = [
  [/tatkal|train|irctc|flight|bus|ticket|travel|journey|booking|book/i, 'travel'],
  [/form|apply|application|aadhaar|aadhar|passport|certificate|licen[cs]e|visa|submit|registration|portal|pan\b/i, 'government'],
  [/pay|bill|recharge|emi|rent|premium|fee|renew|tax/i, 'payment'],
  [/exam|hall ticket|admission|counsell?ing|entrance|result/i, 'exam'],
];
export const guessCategory = (t: string) => CATEGORY_HINTS.find(([re]) => re.test(t))?.[1] ?? 'other';

/** "Book tatkal AC tomorrow 10am" → { title: "Book tatkal AC", dueAt: ISO, label }. Dates with no time default to 9:00 in `tz`. */
export function parseQuick(text: string, nowTs: number, tz: string): { title: string; dueAt?: string } {
  const results = chrono.parse(text, { instant: new Date(nowTs), timezone: tzOffsetMin(nowTs, tz) }, { forwardDate: true });
  const r = results[0];
  if (!r) return { title: text.trim() };
  let iso = r.start.date().toISOString();
  if (!r.start.isCertain('hour')) iso = localToIso(`${isoToLocal(iso, tz).slice(0, 10)}T09:00`, tz);
  const before = text.slice(0, r.index);
  const after = text.slice(r.index + r.text.length);
  const title = `${before} ${after}`.replace(/\b(on|at|by|before|for|till|until)\s*$/i, '').replace(/\s+/g, ' ').trim();
  return { title: title || text.trim(), dueAt: iso };
}

/** Next occurrence of HH:mm (wall clock in tz) — today if still ahead, otherwise tomorrow. */
export function nextAt(hh: number, mm: number, nowTs: number, tz: string): string {
  const today = isoToLocal(new Date(nowTs).toISOString(), tz).slice(0, 10);
  let iso = localToIso(`${today}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, tz);
  if (new Date(iso).getTime() <= nowTs + 60_000) {
    const t = new Date(new Date(iso).getTime() + 86400000);
    iso = localToIso(`${isoToLocal(t.toISOString(), tz).slice(0, 10)}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, tz);
  }
  return iso;
}

/** Short relative text for lists: "in 3h 20m", "Missed 2h ago". */
export function relText(dueMs: number, now: number, missed: boolean) {
  const d = humanDelta(dueMs - now);
  return missed ? `Missed ${d.replace(' late', '')} ago` : d;
}
/** "Sat 6:00 PM" style with the weekday, for the history wording. */
export const fmtShort = (iso: string, tz: string) => `${fmtDay(iso, tz)}, ${fmtTime(iso, tz)}`;
export const REMIND_LABEL = (m: number) => m === 0 ? 'at the time' : m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? '' : 's'}` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? '' : 's'}` : `${m} min`;
