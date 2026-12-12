import { describe, expect, it } from 'vitest';
import { compile, tokenize } from './rql.js';

const ctx = { userId: 'u1', now: new Date('2026-01-10T00:00:00Z') };

describe('RQL', () => {
  it('tokenizes fields, negation, lists and quotes', () => {
    expect(tokenize('status:"In Review",done -type:epic hello')).toEqual([
      { neg: false, field: 'status', op: ':', value: '"In Review",done' },
      { neg: true, field: 'type', op: ':', value: 'epic' },
      { neg: false, field: undefined, op: undefined, value: 'hello' },
    ]);
  });

  it('parameterizes every literal', () => {
    const evil = "x'; select 1;--";
    const q = compile(`status:"${evil}"`, ctx);
    expect(q.where[0]).toBe('lower(s.name) = any($1::text[])');
    expect(q.params).toEqual([[evil]]);
  });

  it('handles assignee:me, enums, negation and order', () => {
    const q = compile('assignee:me priority:urgent,high -label:wontfix order:-priority', ctx);
    expect(q.params).toEqual(['u1', ['urgent', 'high'], ['wontfix']]);
    expect(q.where[2]).toMatch(/^not coalesce/);
    expect(q.orderBy).toMatch(/desc nulls last$/);
  });

  it('resolves relative dates', () => {
    expect(compile('created>7d', ctx).params[0]).toBe('2026-01-03T00:00:00.000Z');
  });

  it('respects paramOffset and free text', () => {
    const q = compile('login bug', { ...ctx, paramOffset: 2 });
    expect(q.where[0]).toContain('$3');
    expect(q.params).toEqual(['login bug', '%login bug%']);
  });

  it('rejects unknown fields and enum values', () => {
    expect(() => compile('foo:bar', ctx)).toThrow(/Unknown field/);
    expect(() => compile('priority:extreme', ctx)).toThrow(/Unknown priority/);
  });

  it('parses ticket keys', () => {
    expect(compile('key:ENG-12', ctx).params).toEqual(['ENG', 12]);
  });
});
