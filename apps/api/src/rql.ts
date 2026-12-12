/**
 * RQL — Relay Query Language. A compact, JQL-like search syntax compiled to *parameterized* SQL.
 *
 *   status:"In Review",done  priority:urgent,high  -type:epic  assignee:me  label:backend
 *   is:open is:breached is:overdue is:unassigned  created>7d  updated<2026-01-01  points>=3
 *   sprint:active  project:ENG  key:ENG-12  order:-priority  "free text search"
 *
 * Values are never interpolated: every literal becomes a $n placeholder.
 */
import { badRequest } from './errors.js';

export interface CompiledQuery { where: string[]; params: unknown[]; orderBy: string }
export interface RqlContext { userId: string; paramOffset?: number; now?: Date }

type Token = { neg: boolean; field?: string; op?: string; value: string };

export function tokenize(input: string): Token[] {
  const out: Token[] = [];
  const item = '(?:"[^"]*"|[^\\s",]+)';
  const re = new RegExp(`(-)?(?:([a-z_]+)(:|>=|<=|>|<|=))?(${item}(?:,${item})*)`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    const [, neg, field, op, raw] = m;
    const value = !field && /^".*"$/.test(raw) ? raw.slice(1, -1) : raw;
    out.push({ neg: !!neg, field: field?.toLowerCase(), op, value });
  }
  return out;
}

const splitList = (v: string) =>
  (v.match(/"[^"]*"|[^,]+/g) ?? []).map((s) => s.replace(/^"|"$/g, '').trim()).filter(Boolean);

const ENUMS: Record<string, string[]> = {
  priority: ['urgent', 'high', 'medium', 'low'],
  type: ['epic', 'story', 'task', 'bug', 'incident', 'request'],
  category: ['todo', 'in_progress', 'done'],
};

const ORDER: Record<string, string> = {
  priority: "array_position(array['urgent','high','medium','low']::ticket_priority[], t.priority)",
  created: 't.created_at', updated: 't.updated_at', due: 't.due_at', rank: 't.rank',
  points: 't.story_points', sla: 't.sla_due_at', number: 't.number',
};

const UNIT_MS = { m: 60e3, h: 3600e3, d: 86400e3, w: 7 * 86400e3 } as const;

export function parseWhen(v: string, now: Date): Date {
  const rel = /^(\d+)([mhdw])$/.exec(v);
  if (rel) return new Date(now.getTime() - Number(rel[1]) * UNIT_MS[rel[2] as keyof typeof UNIT_MS]);
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw badRequest(`Invalid date "${v}" (use 7d, 12h, 2w or an ISO date)`);
  return d;
}

export function compile(input: string, ctx: RqlContext): CompiledQuery {
  const params: unknown[] = [];
  const offset = ctx.paramOffset ?? 0;
  const now = ctx.now ?? new Date();
  const p = (v: unknown) => { params.push(v); return `$${offset + params.length}`; };
  const where: string[] = [];
  const text: string[] = [];
  let orderBy = 't.rank asc';

  for (const tok of tokenize(input.trim())) {
    if (!tok.field) { text.push(tok.value); continue; }
    const values = splitList(tok.value);
    const lower = values.map((v) => v.toLowerCase());
    let clause: string;

    const cmp = (col: string, isDate: boolean) => {
      const op = tok.op === ':' || tok.op === '=' ? '=' : tok.op!;
      if (isDate) {
        // Relative semantics: created>7d means "newer than 7 days ago".
        const sqlOp = ({ '>': '>=', '<': '<', '>=': '>=', '<=': '<=', '=': '>=' } as Record<string, string>)[op];
        return `${col} ${sqlOp} ${p(parseWhen(values[0], now).toISOString())}`;
      }
      const n = Number(values[0]);
      if (Number.isNaN(n)) throw badRequest(`"${tok.field}" expects a number`);
      return `${col} ${op} ${p(n)}`;
    };

    switch (tok.field) {
      case 'status':
        clause = `lower(s.name) = any(${p(lower)}::text[])`; break;
      case 'category':
        lower.forEach((v) => { if (!ENUMS.category.includes(v)) throw badRequest(`Unknown category "${v}"`); });
        clause = `s.category = any(${p(lower)}::status_category[])`; break;
      case 'priority': case 'type':
        lower.forEach((v) => { if (!ENUMS[tok.field!].includes(v)) throw badRequest(`Unknown ${tok.field} "${v}"`); });
        clause = `t.${tok.field} = any(${p(lower)}::ticket_${tok.field}[])`; break;
      case 'assignee': case 'reporter': {
        const col = tok.field === 'assignee' ? 't.assignee_id' : 't.reporter_id';
        const parts: string[] = [];
        const people: string[] = [];
        for (const v of lower) {
          if (v === 'me') parts.push(`${col} = ${p(ctx.userId)}`);
          else if (v === 'none') parts.push(`${col} is null`);
          else people.push(v);
        }
        if (people.length) {
          const ph = p(people);
          parts.push(`${col} in (select id from users where email = any(${ph}::citext[]) or lower(name) = any(${ph}::text[]))`);
        }
        clause = `(${parts.join(' or ')})`; break;
      }
      case 'label':
        clause = `t.labels && ${p(lower)}::text[]`; break;
      case 'project':
        clause = `p.key = any(${p(values.map((v) => v.toUpperCase()))}::text[])`; break;
      case 'sprint': {
        const parts: string[] = [];
        const names: string[] = [];
        for (const v of lower) {
          if (v === 'active') parts.push(`sp.state = 'active'`);
          else if (v === 'none' || v === 'backlog') parts.push('t.sprint_id is null');
          else names.push(v);
        }
        if (names.length) parts.push(`lower(sp.name) = any(${p(names)}::text[])`);
        clause = `(${parts.join(' or ')})`; break;
      }
      case 'is': {
        const map: Record<string, string> = {
          open: "s.category <> 'done'", resolved: "s.category = 'done'", done: "s.category = 'done'",
          breached: 't.sla_breached', unassigned: 't.assignee_id is null',
          overdue: "(t.due_at < now() and s.category <> 'done')", epic: "t.type = 'epic'",
        };
        clause = `(${lower.map((v) => { if (!map[v]) throw badRequest(`Unknown is:${v}`); return map[v]; }).join(' or ')})`;
        break;
      }
      case 'created': case 'updated': case 'due': case 'resolved':
        clause = cmp(`t.${tok.field}_at`, true); break;
      case 'points':
        clause = cmp('t.story_points', false); break;
      case 'key': {
        const parts = values.map((v) => {
          const km = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(v);
          if (!km) throw badRequest(`Invalid key "${v}"`);
          return `(p.key = ${p(km[1].toUpperCase())} and t.number = ${p(Number(km[2]))})`;
        });
        clause = `(${parts.join(' or ')})`; break;
      }
      case 'order': {
        const desc = values[0].startsWith('-');
        const col = ORDER[values[0].replace(/^-/, '').toLowerCase()];
        if (!col) throw badRequest(`Cannot order by "${values[0]}"`);
        orderBy = `${col} ${desc ? 'desc' : 'asc'} nulls last`;
        continue;
      }
      default:
        throw badRequest(`Unknown field "${tok.field}"`);
    }
    where.push(tok.neg ? `not coalesce(${clause}, false)` : clause);
  }

  if (text.length) {
    const q = text.join(' ');
    // Stemmed full-text match OR substring/trigram match on title (handles partial words).
    where.push(`(t.search @@ websearch_to_tsquery('english', ${p(q)}) or t.title ilike ${p(`%${q}%`)})`);
  }
  return { where, params, orderBy };
}
