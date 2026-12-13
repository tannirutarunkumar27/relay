import { describe, expect, it } from 'vitest';
import { coalesceActivity } from './activity.js';

const at = (min: number, sec = 0) => new Date(Date.UTC(2026, 11, 13, 9, min, sec));
let id = 0;
const upd = (min: number, changes: Record<string, { from: unknown; to: unknown }>, sec = 0) => ({ id: ++id, action: 'updated', changes, created_at: at(min, sec) });

describe('coalesceActivity', () => {
  it('merges a burst of reminder edits into one row, keeping the first "from" and the last "to"', () => {
    const rows = [
      upd(2, { remindBefore: { from: [1440, 60, 10, 0], to: [60, 10, 0] } }, 1),
      upd(2, { remindBefore: { from: [60, 10, 0], to: [60, 0] } }, 5),
      upd(2, { remindBefore: { from: [60, 0], to: [60] } }, 9),
    ];
    const out = coalesceActivity(rows);
    expect(out).toHaveLength(1);
    expect(out[0].changes!.remindBefore).toEqual({ from: [1440, 60, 10, 0], to: [60] });
    expect(out[0].merged).toBe(3);
  });

  it('drops a change that ends where it started (A to B to A)', () => {
    const out = coalesceActivity([upd(1, { priority: { from: 'medium', to: 'high' } }), upd(1, { priority: { from: 'high', to: 'medium' } }, 20)]);
    expect(out).toHaveLength(0);
  });

  it('does not merge different fields, distant edits, or important events', () => {
    const rows = [
      { id: ++id, action: 'created', changes: {}, created_at: at(0) },
      upd(1, { dueAt: { from: 'a', to: 'b' } }),
      upd(1, { remindBefore: { from: [1], to: [2] } }, 10),
      upd(10, { remindBefore: { from: [2], to: [3] } }), // 9 minutes later: separate
      { id: ++id, action: 'phase', changes: { phase: { from: 'open', to: 'done' } }, created_at: at(10, 5) },
      { id: ++id, action: 'phase', changes: { phase: { from: 'done', to: 'open' } }, created_at: at(10, 9) },
    ];
    const out = coalesceActivity(rows);
    expect(out.map((r) => r.action)).toEqual(['phase', 'phase', 'updated', 'updated', 'updated', 'created']); // newest first
  });

  it('keeps events apart when another kind of event sits between them', () => {
    const out = coalesceActivity([
      upd(1, { remindBefore: { from: [1], to: [2] } }),
      { id: ++id, action: 'commented', changes: null, created_at: at(1, 10) },
      upd(1, { remindBefore: { from: [2], to: [3] } }, 20),
    ]);
    expect(out).toHaveLength(3);
  });
});
