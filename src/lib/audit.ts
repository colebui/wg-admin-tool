import { query, tx, type Queryable } from './db';
import { randomToken, sha256 } from './crypto';
import { MASK, mask } from './mask';
import { containing, storableJson } from './text';

export type AuditActorType = 'admin' | 'scim' | 'system';
export type AuditOutcome = 'success' | 'denied' | 'failure';

export interface AuditEntry {
  actorType: AuditActorType;
  actorId?: string | null;
  actorName?: string | null;
  action: string;
  targetType?: string | null;
  targetId?: string | null;
  targetName?: string | null;
  outcome?: AuditOutcome;
  ip?: string | null;
  userAgent?: string | null;
  details?: Record<string, unknown>;
  /** Only for seeding/backfill. Defaults to now. Must not go backwards relative to the previous row. */
  occurredAt?: Date;
}

export interface AuditRow {
  id: number;
  occurred_at: Date;
  actor_type: AuditActorType;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_name: string | null;
  outcome: AuditOutcome;
  ip: string | null;
  user_agent: string | null;
  details: Record<string, unknown>;
  prev_hash: string | null;
  hash: string;
  /** Random, part of the hash, and never shown. Null in entries from before migration 006. */
  salt: string | null;
}

/** JSON with object keys sorted at every level, so jsonb round-trips hash identically. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value && typeof value === 'object' && !(value instanceof Date)) {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value instanceof Date ? value.toISOString() : value ?? null);
}

type HashInput = Omit<AuditRow, 'id' | 'hash'>;

export function computeHash(row: HashInput): string {
  const body = canonicalJson({
    occurred_at: row.occurred_at,
    actor_type: row.actor_type,
    actor_id: row.actor_id,
    actor_name: row.actor_name,
    action: row.action,
    target_type: row.target_type,
    target_id: row.target_id,
    target_name: row.target_name,
    outcome: row.outcome,
    ip: row.ip,
    user_agent: row.user_agent,
    details: row.details,
    salt: row.salt ?? undefined, // left out where there is none, or old entries would no longer match
  });
  return sha256(`${row.prev_hash ?? 'GENESIS'}|${body}`);
}

// Any constant works; it just has to be the same for every writer.
const AUDIT_LOCK_KEY = 0x5741_4144; // "WAAD"

async function insert(entry: AuditEntry, db: Queryable): Promise<AuditRow> {
  // Serialise writers so each row links to the true previous row. The lock is released at commit.
  await db.query('select pg_advisory_xact_lock($1)', [AUDIT_LOCK_KEY]);
  const prev = await db.query<{ hash: string }>('select hash from audit_log order by id desc limit 1');
  // Set the time here (millisecond precision) rather than with now(), so the hash round-trips.
  const occurredAt = entry.occurredAt ?? new Date();
  // Without what Postgres can't store: it would refuse the entry, or keep a text that no longer matches the hash.
  const row: HashInput = storableJson({
    occurred_at: occurredAt,
    actor_type: entry.actorType,
    actor_id: entry.actorId ?? null,
    actor_name: entry.actorName ?? null,
    action: entry.action,
    target_type: entry.targetType ?? null,
    target_id: entry.targetId ?? null,
    target_name: entry.targetName ?? null,
    outcome: entry.outcome ?? 'success',
    ip: entry.ip ?? null,
    user_agent: entry.userAgent ?? null,
    details: entry.details ?? {},
    prev_hash: prev.rows[0]?.hash ?? null,
    salt: randomToken(16),
  });
  const hash = computeHash(row);
  const res = await db.query<AuditRow>(
    `insert into audit_log (occurred_at, actor_type, actor_id, actor_name, action, target_type, target_id,
       target_name, outcome, ip, user_agent, details, prev_hash, hash, salt)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) returning *`,
    [
      row.occurred_at, row.actor_type, row.actor_id, row.actor_name, row.action, row.target_type,
      row.target_id, row.target_name, row.outcome, row.ip, row.user_agent, row.details, row.prev_hash, hash, row.salt,
    ],
  );
  return res.rows[0]!;
}

/**
 * Appends one entry. Pass `db` (a client inside an open transaction) to commit the audit row
 * atomically with the change it describes; otherwise it runs in its own transaction.
 */
export async function recordAudit(entry: AuditEntry, db?: Queryable): Promise<AuditRow> {
  if (db) return insert(entry, db);
  return tx((client) => insert(entry, client));
}

export interface ChainReport {
  ok: boolean;
  checked: number;
  firstBadId: number | null;
  reason: string | null;
}

/** Walks the whole chain and recomputes every hash. */
export async function verifyAuditChain(db?: Queryable): Promise<ChainReport> {
  const rows = await query<AuditRow>('select * from audit_log order by id asc', [], db);
  let prevHash: string | null = null;
  for (const row of rows) {
    if (row.prev_hash !== prevHash) {
      return { ok: false, checked: rows.length, firstBadId: row.id, reason: 'Link to previous entry is broken (a row was removed or reordered).' };
    }
    if (computeHash(row) !== row.hash) {
      return { ok: false, checked: rows.length, firstBadId: row.id, reason: 'Entry contents do not match its hash (the row was edited).' };
    }
    prevHash = row.hash;
  }
  return { ok: true, checked: rows.length, firstBadId: null, reason: null };
}

export interface AuditFilter {
  q?: string;
  action?: string;
  outcome?: AuditOutcome;
  actorType?: AuditActorType;
  limit?: number;
  before?: number;
}

/**
 * Entries, newest first. With `privacy`, the words only match what the page shows readable. Matching a
 * hidden name or address as well would answer yes or no to every guess, and give it away letter by letter.
 */
export async function listAudit(f: AuditFilter = {}, privacy = false) {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.action) add('action like ?', `${f.action}%`);
  if (f.outcome) add('outcome = ?', f.outcome);
  if (f.actorType) add('actor_type = ?', f.actorType);
  if (f.before) add('id < ?', f.before);
  if (f.q) {
    params.push(containing(f.q));
    const q = `$${params.length}`;
    const target = privacy ? `(target_name ilike ${q} and target_type in (${IMPERSONAL.map((t) => `'${t}'`).join(', ')}))` : `target_name ilike ${q}`;
    const actor = privacy ? `(actor_name ilike ${q} and actor_type <> 'admin')` : `actor_name ilike ${q}`;
    where.push(`(action ilike ${q} or target_id ilike ${q} or ${target} or ${actor})`);
  }
  params.push(Math.min(f.limit ?? 50, 1000));
  return query<AuditRow & { prev_salted: boolean | null }>(
    `select a.*, (select b.salt is not null from audit_log b where b.id < a.id order by b.id desc limit 1) as prev_salted
       from audit_log a ${where.length ? `where ${where.join(' and ')}` : ''}
     order by id desc limit $${params.length}`,
    params,
  );
}

/** An entry's hash and the one before it, masked where they could confirm a guess of a name that is masked. */
export const auditHashes = (r: Pick<AuditRow, 'hash' | 'prev_hash' | 'salt'> & { prev_salted: boolean | null }, privacy: boolean) => ({
  hash: privacy && !r.salt ? MASK : r.hash,
  previous: r.prev_hash === null ? 'genesis' : privacy && !r.prev_salted ? MASK : r.prev_hash,
});

/** Targets that are not a person: their names and ids stay readable in privacy mode. */
const IMPERSONAL = ['group', 'token', 'world_guide', 'permission', 'event', 'setting'];

/** What an entry was about, masked when it is a person and privacy mode is on. */
export function auditTarget(r: Pick<AuditRow, 'target_type' | 'target_name' | 'target_id'>, privacy: boolean): string | null {
  if (!privacy || IMPERSONAL.includes(r.target_type ?? '')) return r.target_name ?? r.target_id;
  if (r.target_name) return mask(r.target_name, r.target_name.includes('@') ? 'email' : 'name');
  return r.target_id ? mask(r.target_id, 'id') : null;
}

/** Who did it, masked when it is a person and privacy mode is on. */
export function auditActor(r: Pick<AuditRow, 'actor_type' | 'actor_name'>, privacy: boolean): string {
  if (!r.actor_name) return r.actor_type;
  return privacy && r.actor_type === 'admin' ? mask(r.actor_name, r.actor_name.includes('@') ? 'email' : 'name') : r.actor_name;
}
