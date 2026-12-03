import { ScimError } from './errors';

// A deliberately small SCIM filter parser (RFC 7644 §3.4.2.2): `attr op "value"` joined by `and`.
// That covers everything Entra ID's provisioning service sends:
//   userName eq "a@b.com", externalId eq "...", displayName eq "Group", id eq "..."
// Anything else returns 400 invalidFilter, which Entra treats as "unsupported" rather than an outage.

export type FilterOp = 'eq' | 'ne' | 'co' | 'sw' | 'ew' | 'pr';

export interface FilterClause {
  attr: string;
  op: FilterOp;
  value: string | boolean | null;
}

const CLAUSE_RE = /^\s*([A-Za-z][\w.:-]*)\s+(eq|ne|co|sw|ew|pr)\b(?:\s+("(?:[^"\\]|\\.)*"|true|false|null))?\s*/i;

export function parseFilter(input: string | null | undefined): FilterClause[] {
  if (!input || !input.trim()) return [];
  const clauses: FilterClause[] = [];
  let rest = input.trim();
  for (;;) {
    const m = CLAUSE_RE.exec(rest);
    if (!m) throw new ScimError(400, `Unsupported filter: ${input}`, 'invalidFilter');
    const op = m[2]!.toLowerCase() as FilterOp;
    const raw = m[3];
    if (op !== 'pr' && raw === undefined) throw new ScimError(400, `Filter is missing a value: ${input}`, 'invalidFilter');
    let value: FilterClause['value'] = null;
    if (raw !== undefined) {
      if (raw.startsWith('"')) value = JSON.parse(raw) as string;
      else if (raw === 'true' || raw === 'false') value = raw === 'true';
    }
    clauses.push({ attr: m[1]!, op, value });
    rest = rest.slice(m[0].length);
    if (!rest) return clauses;
    const and = /^and\s+/i.exec(rest);
    if (!and) throw new ScimError(400, `Only "and" is supported between filter clauses: ${input}`, 'invalidFilter');
    rest = rest.slice(and[0].length);
  }
}

/**
 * Turns clauses into a SQL where-fragment using an attribute -> column map.
 * String comparisons are case-insensitive, matching SCIM's caseExact=false default for these attributes.
 */
export function filterToSql(
  clauses: FilterClause[],
  columns: Record<string, { col: string; type?: 'text' | 'bool' | 'uuid' }>,
  params: unknown[],
): string {
  const parts = clauses.map((c) => {
    const key = Object.keys(columns).find((k) => k.toLowerCase() === c.attr.toLowerCase());
    if (!key) throw new ScimError(400, `Filtering on "${c.attr}" is not supported`, 'invalidFilter');
    const { col, type = 'text' } = columns[key]!;
    if (c.op === 'pr') return `${col} is not null`;
    if (type === 'bool') {
      if (c.op !== 'eq' && c.op !== 'ne') throw new ScimError(400, `Operator ${c.op} is not valid for ${c.attr}`, 'invalidFilter');
      params.push(c.value === true || c.value === 'true');
      return `${col} ${c.op === 'eq' ? '=' : '<>'} $${params.length}`;
    }
    const v = String(c.value ?? '');
    if (type === 'uuid') {
      // Comparing a uuid column against a non-uuid string would throw in Postgres; compare as text.
      params.push(v.toLowerCase());
      return `${col}::text ${c.op === 'ne' ? '<>' : '='} $${params.length}`;
    }
    const pattern = { eq: v, ne: v, co: `%${escapeLike(v)}%`, sw: `${escapeLike(v)}%`, ew: `%${escapeLike(v)}` }[c.op];
    params.push(c.op === 'eq' || c.op === 'ne' ? v.toLowerCase() : pattern);
    if (c.op === 'eq') return `lower(${col}) = $${params.length}`;
    if (c.op === 'ne') return `(${col} is null or lower(${col}) <> $${params.length})`;
    return `${col} ilike $${params.length}`;
  });
  return parts.length ? parts.join(' and ') : 'true';
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (ch) => `\\${ch}`);
