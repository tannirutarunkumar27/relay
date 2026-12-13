/**
 * Read-time grouping of a ticket's activity so the history stays readable.
 * Raw rows are kept in the database; consecutive "updated" rows that touch the same fields within WINDOW_MS
 * merge into one (first "from", last "to"), and a change that ends where it started disappears.
 * Created / phase / missed / comment / snooze / restore rows are never merged.
 */
export interface ActivityRow { id: number; action: string; changes: Record<string, { from: unknown; to: unknown }> | null; created_at: Date | string }
export interface GroupedActivity extends ActivityRow { merged: number }

export const WINDOW_MS = 2 * 60_000;
const t = (d: Date | string) => new Date(d).getTime();
const sameKeys = (a: object, b: object) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** `rows` may arrive in any order; the result is newest first. */
export function coalesceActivity(rows: ActivityRow[]): GroupedActivity[] {
  const asc = [...rows].sort((a, b) => t(a.created_at) - t(b.created_at) || a.id - b.id);
  const out: GroupedActivity[] = [];
  let lastAt = 0;
  for (const r of asc) {
    const prev = out[out.length - 1];
    const at = t(r.created_at);
    const mergeable = r.action === 'updated' && r.changes && prev?.action === 'updated' && prev.changes
      && at - lastAt <= WINDOW_MS && sameKeys(prev.changes, r.changes);
    if (mergeable) {
      for (const [k, v] of Object.entries(r.changes!)) prev.changes![k] = { from: prev.changes![k].from, to: v.to };
      prev.merged += 1;
      prev.id = r.id;
      prev.created_at = r.created_at;
    } else {
      out.push({ ...r, changes: r.changes ? JSON.parse(JSON.stringify(r.changes)) : r.changes, merged: 1 });
    }
    lastAt = at;
  }
  // net-zero changes (A to B to A) are dropped
  const kept = out.filter((r) => {
    if (r.action !== 'updated' || !r.changes) return true;
    for (const k of Object.keys(r.changes)) if (same(r.changes[k].from, r.changes[k].to)) delete r.changes[k];
    return Object.keys(r.changes).length > 0;
  });
  return kept.reverse();
}
