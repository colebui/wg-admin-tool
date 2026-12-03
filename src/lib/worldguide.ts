// Pull sync from the World Guide backend's adminApi (contract: world-tour-guide docs/usage-and-audit.md).
import { one, query, tx, type Queryable } from './db';
import { config } from './config';
import { recordAudit, type AuditEntry } from './audit';

type Fetch = typeof fetch;

interface ApiUsageEvent {
  id: string;
  uid: string;
  occurredAt: string;
  provider: 'openai' | 'elevenlabs' | 'google';
  model: string;
  operation: string;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  characters?: number;
  requests?: number;
  costUsd?: number;
  priceVersion?: string;
  requestId?: string;
  placeId?: string | null;
  tier?: string | null;
  anonymizedAt?: string | null;
}

interface ApiAuditEvent {
  id: string;
  occurredAt: string;
  action: string;
  actor?: { type?: string; id?: string; email?: string };
  targetUid?: string;
  source?: string;
  details?: Record<string, unknown>;
}

interface ApiUser {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  providers?: string[];
  isAnonymous?: boolean;
  authDeleted?: boolean;
  plan?: 'free' | 'subscriber';
  usedDays?: string[];
  createdAt?: string | null;
  lastSignInAt?: string | null;
}

export class WorldGuideApi {
  constructor(
    private baseUrl: string,
    private apiKey: string,
    private fetchImpl: Fetch = fetch,
  ) {}

  static fromEnv(fetchImpl?: Fetch) {
    const wg = config.worldGuide;
    return wg.configured ? new WorldGuideApi(wg.url, wg.key, fetchImpl) : null;
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json', ...init.headers },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`World Guide API ${init.method ?? 'GET'} ${path.split('?')[0]} failed: ${res.status} ${body.slice(0, 200)}`);
    }
    return (await res.json()) as T;
  }

  page<K extends 'events' | 'users'>(path: '/usage' | '/audit' | '/users', key: K, cursor: string | null, limit: number) {
    const qs = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
    return this.call<Record<K, unknown[]> & { nextCursor: string | null }>(`${path}?${qs}`);
  }

  resetTrial(uid: string, actor: { id: string; email: string | null }, reason?: string) {
    return this.call<{ ok: true; previousUsedDays: string[] }>(`/users/${encodeURIComponent(uid)}/reset-trial`, {
      method: 'POST',
      body: JSON.stringify({ actor: { id: actor.id, ...(actor.email ? { email: actor.email } : {}) }, ...(reason ? { reason } : {}) }),
    });
  }
}

const isoOrNull = (v: string | null | undefined) => (v ? new Date(v) : null);

export async function upsertUsers(db: Queryable, users: ApiUser[]) {
  for (const u of users) {
    await db.query(
      `insert into app_users (uid, email, display_name, providers, is_anonymous, auth_deleted, plan, used_days, created_at, last_sign_in_at, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       on conflict (uid) do update set email = excluded.email, display_name = excluded.display_name,
         providers = excluded.providers, is_anonymous = excluded.is_anonymous, auth_deleted = excluded.auth_deleted,
         plan = excluded.plan, used_days = excluded.used_days, created_at = excluded.created_at,
         last_sign_in_at = excluded.last_sign_in_at, synced_at = now()`,
      [
        u.uid, u.email ?? null, u.displayName ?? null, u.providers ?? [], u.isAnonymous ?? false, u.authDeleted ?? false,
        u.plan === 'subscriber' ? 'subscriber' : 'free', u.usedDays ?? [], isoOrNull(u.createdAt), isoOrNull(u.lastSignInAt),
      ],
    );
  }
  return users.length;
}

export async function insertUsage(db: Queryable, events: ApiUsageEvent[]) {
  let inserted = 0;
  for (const e of events) {
    const res = await db.query(
      `insert into usage_events (id, uid, occurred_at, provider, model, operation, input_tokens, cached_input_tokens,
         output_tokens, characters, requests, cost_usd, place_id, request_id, tier, price_version, anonymized_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
       on conflict (id) do update set uid = excluded.uid, anonymized_at = excluded.anonymized_at
         where usage_events.uid is distinct from excluded.uid`,
      [
        e.id, e.uid, new Date(e.occurredAt), e.provider, e.model, e.operation, e.inputTokens ?? 0, e.cachedInputTokens ?? 0,
        e.outputTokens ?? 0, e.characters ?? 0, e.requests ?? 0, e.costUsd ?? 0, e.placeId ?? null, e.requestId ?? null,
        e.tier ?? null, e.priceVersion ?? null, isoOrNull(e.anonymizedAt),
      ],
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}

export async function insertAppAudit(db: Queryable, events: ApiAuditEvent[]) {
  let inserted = 0;
  for (const e of events) {
    const res = await db.query(
      `insert into app_audit_events (id, occurred_at, action, actor_type, actor_id, actor_email, target_uid, source, details)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing`,
      [e.id, new Date(e.occurredAt), e.action, e.actor?.type ?? null, e.actor?.id ?? null, e.actor?.email ?? null,
        e.targetUid ?? null, e.source ?? null, e.details ?? {}],
    );
    if (res.rowCount) {
      inserted += 1;
      // The backend anonymises usage rows on account delete, but we only pull new rows,
      // so mirror the rewrite here (contract: "the console must do the same to its own copy").
      if (e.action === 'account.delete' && e.targetUid) await anonymizeUser(db, e.targetUid);
    }
  }
  return inserted;
}

export async function anonymizeUser(db: Queryable, uid: string) {
  await db.query(`update usage_events set uid = 'deleted', anonymized_at = coalesce(anonymized_at, now()) where uid = $1`, [uid]);
  await db.query(`update app_users set email = null, display_name = null, auth_deleted = true where uid = $1`, [uid]);
}

type Stream = 'users' | 'usage' | 'audit';

export interface SyncResult {
  users: number;
  usage: number;
  audit: number;
  error?: string;
}

/** Pulls every stream until its cursor is exhausted. Usage and audit resume from the stored cursor. */
export async function syncWorldGuide(
  api: WorldGuideApi,
  actor: Pick<AuditEntry, 'actorType' | 'actorId' | 'actorName'>,
  opts: { maxPages?: number } = {},
): Promise<SyncResult> {
  const maxPages = opts.maxPages ?? 200;
  const result: SyncResult = { users: 0, usage: 0, audit: 0 };

  const run = async (stream: Stream) => {
    const state = await one<{ cursor: string | null }>('select cursor from sync_state where stream = $1', [stream]);
    // Users are paged by uid, so new users can land before the stored cursor: always re-read them all.
    let cursor = stream === 'users' ? null : state?.cursor ?? null;
    let lastGood = cursor;
    for (let i = 0; i < maxPages; i++) {
      const path = stream === 'users' ? '/users' : stream === 'usage' ? '/usage' : '/audit';
      const page = await api.page(path, stream === 'users' ? 'users' : 'events', cursor, stream === 'users' ? 100 : 500);
      const rows = (stream === 'users' ? (page as { users: unknown[] }).users : (page as { events: unknown[] }).events) ?? [];
      const n = await tx(async (db) => {
        if (stream === 'users') return upsertUsers(db, rows as ApiUser[]);
        if (stream === 'usage') return insertUsage(db, rows as ApiUsageEvent[]);
        return insertAppAudit(db, rows as ApiAuditEvent[]);
      });
      result[stream] += n;
      if (page.nextCursor) lastGood = page.nextCursor;
      if (!page.nextCursor || rows.length === 0) break;
      cursor = page.nextCursor;
    }
    await query(
      `insert into sync_state (stream, cursor, last_run_at, last_ok_at, last_error, rows_total)
       values ($1, $2, now(), now(), null, $3)
       on conflict (stream) do update set cursor = excluded.cursor, last_run_at = now(), last_ok_at = now(),
         last_error = null, rows_total = sync_state.rows_total + $3`,
      [stream, stream === 'users' ? null : lastGood, result[stream]],
    );
  };

  try {
    await run('users');
    await run('usage');
    await run('audit');
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
    await query(
      `insert into sync_state (stream, last_run_at, last_error) values ('usage', now(), $1)
       on conflict (stream) do update set last_run_at = now(), last_error = $1`,
      [result.error],
    );
  }
  await recordAudit({
    ...actor,
    action: 'sync.run',
    outcome: result.error ? 'failure' : 'success',
    targetType: 'world_guide',
    targetName: 'World Guide backend',
    details: { ...result },
  });
  return result;
}

export const syncStatus = () =>
  query<{ stream: Stream; last_run_at: Date | null; last_ok_at: Date | null; last_error: string | null; rows_total: number }>(
    'select stream, last_run_at, last_ok_at, last_error, rows_total from sync_state order by stream',
  );
