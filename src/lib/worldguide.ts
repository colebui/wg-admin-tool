// Pull sync from the World Guide backend's adminApi (contracts: world-tour-guide docs/usage-and-audit.md
// and docs/tracing.md).
//
// Every kind of data is one entry in STREAMS below: where it is, how it is read, and how it is stored.
// Adding one means adding an entry and its table. Two rules keep an older console working with a newer
// backend and the other way round: fields the console doesn't know are ignored, and a stream the backend
// doesn't have yet (404) is noted as "not deployed" without failing the rest.
import { changeData, one, query, type Queryable } from './db';
import { config } from './config';
import { recordAudit, type AuditEntry } from './audit';
import { mask } from './mask';
import { getSetting, PLANS, setSetting, type Offer, type Settings } from './settings';
import { cut, storable, storableJson } from './text';

type Fetch = typeof fetch;

// ---------- What the backend sends ----------

interface ApiUsageEvent {
  id: string;
  uid: string;
  occurredAt: string;
  /** Open-ended: the backend adds providers when it adds data sources. */
  provider: string;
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

interface ApiSpan {
  spanId: string;
  parentSpanId?: string | null;
  name: string;
  kind?: string;
  step?: string | null;
  depth?: number;
  startOffsetMs?: number;
  durationMs?: number;
  status?: 'ok' | 'error' | 'unset';
  statusMessage?: string | null;
  attributes?: Record<string, unknown>;
  events?: unknown[];
}

/** One OpenTelemetry trace (contract: world-tour-guide docs/tracing.md). */
export interface ApiTrace {
  id: string;
  traceId?: string;
  occurredAt: string;
  name: string;
  route?: string | null;
  status: 'ok' | 'error';
  statusCode?: number | null;
  durationMs: number;
  uid?: string | null;
  requestId?: string | null;
  placeId?: string | null;
  cache?: 'hit' | 'miss' | 'along' | null;
  tier?: string | null;
  model?: string | null;
  spanCount?: number;
  errorCount?: number;
  service?: { revision?: string | null; release?: string | null };
  /** When the reader got each part, in ms from the start of the request (guideMs: all the text). Not before release 2.1.0. */
  milestones?: { firstWordsMs?: number | null; photosMs?: number | null; firstAudioMs?: number | null; guideMs?: number | null } | null;
  anonymizedAt?: string | null;
  spans?: ApiSpan[];
}

export interface ApiUser {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  providers?: string[];
  isAnonymous?: boolean;
  authDeleted?: boolean;
  /** Whether they pay, from a backend without tokens. Otherwise their plan comes with those. */
  plan?: 'free' | 'subscriber';
  /** Where they stand now. Accounts of one person have the same numbers here, so they don't add up. */
  tokens?: {
    plan?: string;
    used?: number;
    limit?: number;
    /** Left of those that never run out. */
    extra?: number;
    resetsAt?: string | null;
  } | null;
  usedDays?: string[];
  /** The same for all accounts of one person. Missing for an account that never said which Apple Account it comes with. */
  person?: string | null;
  createdAt?: string | null;
  lastSignInAt?: string | null;
}

export interface ApiHotPlace {
  id: string;
  placeId?: string | null;
  name: string;
  city?: string | null;
  category?: string | null;
  score: number;
  level?: string | null;
  trend?: { weekPct?: number | null; monthPct?: number | null } | null;
  reasons?: string[];
  signals?: { source?: string; label?: string; value?: string }[];
  sourceName?: string | null;
  sourceUrl?: string | null;
  computedAt?: string | null;
  firstSeenAt?: string | null;
  expiresAt?: string | null;
}

export interface ApiLocalEvent {
  id: string;
  placeId?: string | null;
  placeName: string;
  city?: string | null;
  title: string;
  category?: string | null;
  recurrence?: Record<string, unknown>;
  timeZone?: string | null;
  source?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  confidence?: number | null;
  lastVerifiedAt?: string | null;
  expiresAt?: string | null;
  hidden?: boolean;
}

export interface ApiJobRun {
  id: string;
  job: string;
  occurredAt: string;
  durationMs?: number;
  ok?: boolean;
  itemsRead?: number;
  itemsWritten?: number;
  costUsd?: number;
  error?: string | null;
}

export interface ApiAlertDay {
  day: string;
  updatedAt?: string | null;
  usersOn?: number;
  sessions?: number;
  minutesOn?: number;
  muted?: number;
  sent?: Record<string, number>;
  opened?: Record<string, number>;
  ended?: Record<string, number>;
  settings?: Record<string, Record<string, number>>;
}

export interface ApiGuideBatch {
  id: string;
  startedAt?: string | null;
  endedAt: string;
  guides: number;
  leftOut?: number;
  failed?: number;
  costUsd: number;
  model?: string | null;
  promptVersion?: string | null;
  cities?: { city?: string; guides?: number }[];
}

/** What one account used in one calendar month (UTC). */
export interface ApiTokenMonth {
  uid: string;
  month: string;
  /** The larger of the tokens and the real cost in cents, so it can be more than the actions add up to. */
  used: number;
  costUsd?: number;
  savedUsd?: number;
  /** When the app first refused them something, because they had too few tokens for it. */
  limitReachedAt?: string | null;
  updatedAt?: string | null;
  /** Tokens per day (UTC), without the searches that could tell where someone was. */
  days?: Record<string, number>;
  /** Open-ended: the backend adds an action when it adds something that costs money. */
  actions?: Record<string, { new?: number; saved?: number; tokens?: number; costUsd?: number; savedUsd?: number }>;
}

export interface ApiTokenPrice {
  action: string;
  label?: string | null;
  tokens: number;
  usd?: number;
  basis?: string | null;
}

interface ApiRiskScore {
  score: number;
  /** What it would lead to: none, check, block or review. */
  level: string;
  /** What gave points or took some, the most first. `on` is the day it happened, for what belongs to one. */
  reasons?: { sign: string; points: number; text: string; on?: string | null }[];
}
/** How much an account looks like a bot, or like someone who gets around the limits. */
export interface ApiRisk extends ApiRiskScore {
  uid: string;
  /** Its last request for a guide or a plan. */
  seenAt: string;
  /** The highest it had on a day of the last four weeks. */
  highest?: ApiRiskScore & { on: string };
}

export interface ApiTiming {
  id: string;
  occurredAt: string;
  action: string;
  durationMs: number;
  release?: string | null;
  cache?: string | null;
  network?: string | null;
}

export interface ApiStep {
  /** 1 for the journey's first step, and one more for each after that. */
  n: number;
  /** Seconds since the first step. */
  at: number;
  visit?: number;
  day?: number;
  used?: number | null;
  screen?: string | null;
  /** Open-ended: the app adds steps when it adds buttons. */
  step: string;
  detail?: string | null;
}
/** Some steps that someone took in the app, or the news that all steps of theirs are deleted. */
export interface ApiJourney {
  id: string;
  /** The end of the day it came on (UTC): the backend doesn't say more. */
  occurredAt: string;
  journey: string;
  deleted?: boolean;
  release?: string | null;
  began?: string;
  /** The day of the first step. */
  startedOn?: string;
  steps?: ApiStep[];
}

// ---------- The API client ----------

export class WorldGuideApiError extends Error {
  /** status is 0 when there was no answer at all. */
  constructor(message: string, public status: number) {
    super(message);
  }
}

export interface ApiActor {
  id: string;
  email: string | null;
}
const actorBody = (a: ApiActor) => ({ id: a.id, ...(a.email ? { email: a.email } : {}) });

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

  /** `route` is the address without ids in it. An error names that one, because it ends up in the audit log. */
  private async call<T>(path: string, init: RequestInit = {}, route = path.split('?')[0]): Promise<T> {
    const what = `${init.method ?? 'GET'} ${route}`;
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, {
      signal: AbortSignal.timeout(20_000),
      ...init,
      headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json', ...init.headers },
    }).catch((err: unknown) => {
      throw new WorldGuideApiError(`World Guide API ${what} got no answer: ${err instanceof Error ? err.message : String(err)}`, 0);
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new WorldGuideApiError(`World Guide API ${what} failed: ${res.status} ${body.slice(0, 200)}`, res.status);
    }
    // Cleaned here, once and for every stream, so no single text can stop the rows behind it.
    return storableJson((await res.json()) as T);
  }

  async page(path: string, rowsKey: string, cursor: string | null, limit: number): Promise<{ rows: unknown[]; nextCursor: string | null; body: Record<string, unknown> }> {
    const qs = new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) });
    const body = await this.call<Record<string, unknown>>(`${path}?${qs}`);
    const rows = body[rowsKey];
    // Without this check, an answer in another shape would read as "nothing there", and streams that
    // replace their table would empty it.
    if (!Array.isArray(rows)) throw new WorldGuideApiError(`World Guide API GET ${path} sent no "${rowsKey}" list`, 502);
    return { rows, nextCursor: typeof body.nextCursor === 'string' && body.nextCursor ? body.nextCursor : null, body };
  }

  /** What was spent today and this month against the backend's own ceilings. A page waits for this, so not for long. */
  budget() {
    return this.call<Record<string, unknown>>('/budget', { signal: AbortSignal.timeout(4_000) });
  }

  resetTrial(uid: string, actor: ApiActor, reason?: string) {
    return this.call<{ ok: true; previousUsedDays: string[] }>(`/users/${encodeURIComponent(uid)}/reset-trial`, {
      method: 'POST',
      body: JSON.stringify({ actor: actorBody(actor), ...(reason ? { reason } : {}) }),
    }, '/users/{uid}/reset-trial');
  }

  /** What someone may use up a month from now on. Null is the limit everyone has. */
  setTokenLimit(uid: string, limitUsd: number | null, actor: ApiActor, reason?: string) {
    return this.call<{ ok: true; limitUsd: number | null; previousLimitUsd: number | null }>(`/users/${encodeURIComponent(uid)}/token-limit`, {
      method: 'POST',
      body: JSON.stringify({ actor: actorBody(actor), limitUsd, ...(reason ? { reason } : {}) }),
    }, '/users/{uid}/token-limit');
  }

  /** Hides an event from everyone using the app, or brings it back. */
  setEventHidden(id: string, hidden: boolean, actor: ApiActor, reason?: string) {
    return this.call<{ ok: true }>(`/local-events/${encodeURIComponent(id)}/hide`, {
      method: 'POST',
      body: JSON.stringify({ actor: actorBody(actor), hidden, ...(reason ? { reason } : {}) }),
    }, '/local-events/{id}/hide');
  }
}

// ---------- Reading what it sends ----------

const isoOrNull = (v: string | null | undefined) => {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** For rows that must have a time. Better one clear error than a paid call filed under the wrong day. */
const when = (v: string, id: string) => {
  const d = isoOrNull(v);
  if (!d) throw new Error(`Row ${id} has no valid time`);
  return d;
};
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
const numOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const count = (v: unknown) => clamp(Math.round(num(v)), 0, 2_147_483_647); // as much as an integer column holds
const text = (v: unknown, max = 300) => (typeof v === 'string' && cut(storable(v).trim(), max)) || null;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** Tokens, or dollars that go with them: as much as those columns hold. */
const amount = (v: unknown) => clamp(num(v), 0, 1e10);

/** Links to event pages come from the open web, so only http(s) ones are kept: never javascript: or data:. */
export function webUrl(v: unknown): string | null {
  const s = text(v, 1000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password ? u.toString() : null;
  } catch {
    return null;
  }
}

export interface Milestones {
  firstWords: number | null;
  photos: number | null;
  firstAudio: number | null;
  complete: number | null;
}

/** Turned away before there was a guide: out of free days, too fast, not signed in. The backend looks for a saved guide first, so it says "miss". */
const refused = (t: ApiTrace) => num(t.statusCode) >= 400 && num(t.statusCode) < 500;

/**
 * When the reader got each part of a guide. The backend says so from release 2.1.0 on. For older traces
 * it is worked out from the spans (006_discover_and_speed.sql does the same for the ones stored before
 * it). Back then only the words of a streamed guide came early, as Claude wrote them. Photos and
 * narration were sent with the last message, when everything was done, however soon the backend had them.
 */
export function milestonesOf(t: ApiTrace): Milestones {
  const none = { firstWords: null, photos: null, firstAudio: null, complete: null };
  if (t.status === 'error' || refused(t)) return none;
  if (t.milestones) {
    const m = t.milestones;
    return { firstWords: numOrNull(m.firstWordsMs), photos: numOrNull(m.photosMs), firstAudio: numOrNull(m.firstAudioMs), complete: numOrNull(m.guideMs) };
  }
  if (t.cache !== 'hit' && t.cache !== 'miss') return none;
  const spans = t.spans ?? [];
  const eventAt = (name: string, from: ApiSpan[]) => {
    const at = from.flatMap((s) => (s.events ?? []) as { name?: string; offsetMs?: number }[]).filter((e) => e?.name === name).map((e) => numOrNull(e.offsetMs)).filter((x) => x !== null);
    return at.length ? Math.min(...at) : null;
  };
  const worked = (step: string) => spans.some((s) => s.step === step && s.depth === 1 && s.status !== 'error');
  const end = num(t.durationMs);
  const firstByte = eventAt('wg.first_byte', spans.filter((s) => num(s.depth) === 0));
  if (t.cache === 'hit') return { ...none, firstWords: firstByte ?? end, complete: firstByte ?? end };
  const streamed = t.route === '/streamPlaceContent';
  const firstChunk = streamed ? eventAt('gen_ai.first_chunk', spans.filter((s) => s.step === 'llm')) : null;
  const ends = spans.filter((s) => streamed && s.step === 'llm' && s.depth === 1 && s.status !== 'error').map((s) => num(s.startOffsetMs) + num(s.durationMs));
  return {
    firstWords: firstChunk ?? firstByte ?? end,
    photos: worked('photos') ? end : null,
    firstAudio: worked('tts') ? end : null,
    complete: ends.length ? Math.max(...ends) : end,
  };
}

// ---------- Storing it ----------
// Each writer returns how many rows were new or changed, except where noted.

export async function upsertUsers(db: Queryable, users: ApiUser[]) {
  for (const u of users) {
    const t = numOrNull(u.tokens?.limit) === null ? null : u.tokens!;
    await db.query(
      `insert into app_users (uid, email, display_name, providers, is_anonymous, auth_deleted, plan, used_days, person, created_at, last_sign_in_at,
         tokens_used, tokens_limit, tokens_extra, tokens_resets_at, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now())
       on conflict (uid) do update set email = excluded.email, display_name = excluded.display_name,
         providers = excluded.providers, is_anonymous = excluded.is_anonymous, auth_deleted = excluded.auth_deleted,
         plan = excluded.plan, used_days = excluded.used_days, person = excluded.person, created_at = excluded.created_at,
         last_sign_in_at = excluded.last_sign_in_at, tokens_used = excluded.tokens_used, tokens_limit = excluded.tokens_limit,
         tokens_extra = excluded.tokens_extra, tokens_resets_at = excluded.tokens_resets_at, synced_at = now()`,
      [
        u.uid, u.email ?? null, u.displayName ?? null, u.providers ?? [], u.isAnonymous ?? false, u.authDeleted ?? false,
        PLANS.find((p) => p === t?.plan) ?? (u.plan === 'subscriber' ? 'plus' : 'free'), u.usedDays ?? [], text(u.person, 100), isoOrNull(u.createdAt), isoOrNull(u.lastSignInAt),
        t && amount(t.used), t && amount(t.limit), t && amount(t.extra), isoOrNull(t?.resetsAt),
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
         where excluded.uid = 'deleted' and usage_events.uid <> 'deleted'`, // never back to a real id
      [
        e.id, e.uid, when(e.occurredAt, e.id), e.provider || 'unknown', e.model, e.operation, e.inputTokens ?? 0, e.cachedInputTokens ?? 0,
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
      [e.id, when(e.occurredAt, e.id), e.action, e.actor?.type ?? null, e.actor?.id ?? null, e.actor?.email ?? null,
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

/**
 * Inserts new traces with their spans. One that is already here changes in two cases: the backend took
 * the person out of it (uid "deleted"), as with paid calls, or it was stored by a version of this console
 * that didn't know releases yet, and would count as the old backend's.
 */
export async function insertTraces(db: Queryable, traces: ApiTrace[]) {
  let inserted = 0;
  for (const t of traces) {
    const m = milestonesOf(t);
    const res = await db.query<{ inserted: boolean }>(
      `insert into traces (trace_id, occurred_at, name, route, status, status_code, duration_ms, uid, request_id, place_id,
         cache, tier, model, span_count, error_count, service_revision, anonymized_at, service_release, first_words_ms, photos_ms,
         first_audio_ms, complete_ms)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
       on conflict (trace_id) do update set
         uid = case when excluded.uid = 'deleted' then 'deleted' else traces.uid end,
         anonymized_at = coalesce(traces.anonymized_at, excluded.anonymized_at),
         cache = excluded.cache, service_release = excluded.service_release, first_words_ms = excluded.first_words_ms,
         photos_ms = excluded.photos_ms, first_audio_ms = excluded.first_audio_ms, complete_ms = excluded.complete_ms
         where traces.forgotten_at is null and ((excluded.uid = 'deleted' and traces.uid is distinct from 'deleted')
           or (traces.service_release is null and excluded.service_release is not null))
       returning (xmax = 0) as inserted`,
      [
        t.id, when(t.occurredAt, t.id), t.name, t.route ?? null, t.status === 'error' ? 'error' : 'ok', t.statusCode ?? null,
        num(t.durationMs), t.uid ?? null, t.requestId ?? null, t.placeId ?? null,
        !refused(t) && ['hit', 'miss', 'along'].includes(t.cache ?? '') ? t.cache : null, t.tier ?? null, t.model ?? null,
        num(t.spanCount, t.spans?.length ?? 0), num(t.errorCount), t.service?.revision ?? null, isoOrNull(t.anonymizedAt),
        text(t.service?.release, 40), m.firstWords, m.photos, m.firstAudio, m.complete,
      ],
    );
    if (!res.rows[0]?.inserted) continue;
    inserted += 1;
    const spans = t.spans ?? [];
    if (!spans.length) continue;
    await db.query(
      `insert into trace_spans (trace_id, span_id, parent_span_id, name, kind, step, depth, start_offset_ms, duration_ms,
         status, status_message, attributes, events)
       select $1, * from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::float8[],
         $9::float8[], $10::text[], $11::text[], $12::jsonb[], $13::jsonb[])
       on conflict do nothing`,
      [
        t.id, spans.map((s) => s.spanId), spans.map((s) => s.parentSpanId ?? null), spans.map((s) => s.name),
        spans.map((s) => s.kind ?? 'internal'), spans.map((s) => s.step ?? null), spans.map((s) => num(s.depth)),
        spans.map((s) => num(s.startOffsetMs)), spans.map((s) => num(s.durationMs)),
        spans.map((s) => (s.status === 'error' || s.status === 'ok' ? s.status : 'unset')), spans.map((s) => s.statusMessage ?? null),
        spans.map((s) => JSON.stringify(s.attributes ?? {})), spans.map((s) => JSON.stringify(s.events ?? [])),
      ],
    );
  }
  return inserted;
}

export async function anonymizeUser(db: Queryable, uid: string) {
  await db.query(`update usage_events set uid = 'deleted', anonymized_at = coalesce(anonymized_at, now()) where uid = $1`, [uid]);
  await db.query(`update traces set uid = 'deleted', anonymized_at = coalesce(anonymized_at, now()) where uid = $1`, [uid]);
  await db.query(
    `update app_users set email = null, display_name = null, person = null, auth_deleted = true,
            tokens_used = null, tokens_limit = null, tokens_extra = null, tokens_resets_at = null where uid = $1`,
    [uid],
  );
  await db.query('delete from token_months where uid = $1', [uid]);
  await db.query('delete from risk_scores where uid = $1', [uid]);
}

/**
 * A guide that was still being written when its reader deleted the account is stored after the backend
 * took the id off everything else, so it arrives with the real one. A sign-in can outlive its account by
 * an hour. Whatever that id did up to then loses it here.
 *
 * Then the steps of all those requests. An error can name the account as well as `user.id` does ("No document to
 * update: …/users/<id>"), and does so even in a request that the backend itself had made nobody's. No other step
 * can, and looking for every account in every step would take longer with every one that is deleted.
 */
async function finishDeletions(db: Queryable) {
  const late = `from app_audit_events d where d.action = 'account.delete' and d.target_uid = c.uid and c.occurred_at < d.occurred_at + interval '1 hour'`;
  await db.query(`update usage_events c set uid = 'deleted', anonymized_at = coalesce(c.anonymized_at, now()) ${late}`);
  await db.query(`update traces c set uid = 'deleted', anonymized_at = coalesce(c.anonymized_at, now()) ${late}`);
  await db.query(`delete from token_months m using app_audit_events d where d.action = 'account.delete' and d.target_uid = m.uid`);
  await db.query(`delete from risk_scores r using app_audit_events d where d.action = 'account.delete' and d.target_uid = r.uid`);
  await db.query(
    `update trace_spans s set status_message = replace(s.status_message, d.uid, 'deleted'),
            attributes = replace(s.attributes::text, d.uid, 'deleted')::jsonb, events = replace(s.events::text, d.uid, 'deleted')::jsonb
       from traces t, (select distinct target_uid as uid from app_audit_events
                        where action = 'account.delete' and target_uid <> '' and occurred_at > now() - make_interval(days => $1)) d
      where t.uid = 'deleted' and t.forgotten_at is null and s.trace_id = t.trace_id and (s.status = 'error' or s.attributes->>'user.id' <> 'deleted')
        and strpos(concat(s.status_message, s.attributes, s.events), d.uid) > 0`,
    [TRACE_MEMORY_DAYS + 1], // requests from before that have nothing left to say
  );
}

// ---------- Forgetting ----------

/** World Guide's privacy policy: the record of a request says who asked and for which place for 30 days. */
export const TRACE_MEMORY_DAYS = 30;
/** As long as the backend keeps what phones measured. */
const TIMING_DAYS = 90;
/** World Guide's privacy policy says so for the steps people take in the app. Here all of someone's go together, counted from their first day. */
export const JOURNEY_DAYS = 90;
/** What spans keep after that: which step, which service, how it went, how much. Anything not listed goes, also what the backend adds later. */
const KEPT_ATTRIBUTES = [
  'wg.step', 'wg.cache', 'wg.tier', 'wg.rejected', 'wg.app_check', 'wg.subscribed', 'wg.prompt_version', 'wg.photos.count', 'wg.wikipedia.found',
  'wg.tts.characters', 'wg.tts.chunks', 'wg.tts.credits', 'wg.bytes', 'error.type', 'server.address', 'db.system.name', 'db.collection.name',
  'http.request.method', 'http.route', 'http.response.status_code',
  'gen_ai.operation.name', 'gen_ai.provider.name', 'gen_ai.request.model', 'gen_ai.response.model', 'gen_ai.request.stream', 'gen_ai.output.type',
  'gen_ai.response.finish_reasons', 'gen_ai.response.time_to_first_chunk', 'gen_ai.usage.input_tokens', 'gen_ai.usage.cache_read.input_tokens', 'gen_ai.usage.output_tokens',
];

/**
 * Takes the person and the place out of traces older than 30 days, along with the request id, which leads
 * to the person through the paid calls. Times, steps and errors stay, so releases can still be compared.
 * The backend deletes its own copy at that age. Paid calls keep who and when, because that is what a
 * user's cost is counted from, and lose the place. Returns how many traces were changed.
 */
export async function forgetOldTraces(db?: Queryable): Promise<number> {
  const row = await one<{ n: number }>(
    `with old as (
       update traces set uid = null, request_id = null, place_id = null, forgotten_at = now()
        where forgotten_at is null and occurred_at < now() - make_interval(days => $1) returning trace_id
     ), spans as (
       update trace_spans s set status_message = null,
              attributes = coalesce((select jsonb_object_agg(a.key, a.value) from jsonb_each(s.attributes) a where a.key = any($2::text[])), '{}'),
              events = coalesce((select jsonb_agg(jsonb_set(e.value, '{attributes}', '{}') order by e.ordinality) from jsonb_array_elements(s.events) with ordinality e), '[]')
         from old where s.trace_id = old.trace_id
     ), paid as (
       update usage_events set place_id = null where place_id is not null and occurred_at < now() - make_interval(days => $1)
     )
     select count(*)::int as n from old`,
    [TRACE_MEMORY_DAYS, KEPT_ATTRIBUTES],
    db,
  );
  return row!.n;
}

export async function upsertHotPlaces(db: Queryable, places: ApiHotPlace[]) {
  let stored = 0;
  for (const h of places) {
    const id = text(h.id);
    const name = text(h.name);
    const score = numOrNull(h.score);
    if (!id || !name || score === null) continue; // nothing to show without these
    const computedAt = isoOrNull(h.computedAt) ?? new Date();
    const signals = (Array.isArray(h.signals) ? h.signals : [])
      .map((s) => ({ source: text(s?.source, 60), label: text(s?.label, 80), value: text(s?.value, 80) }))
      .filter((s) => s.label && s.value)
      .slice(0, 12);
    await db.query(
      `insert into hot_places (id, place_id, name, city, category, score, level, week_pct, month_pct, reasons, signals, source_name, source_url,
         first_seen_at, computed_at, expires_at, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now())
       on conflict (id) do update set place_id = excluded.place_id, name = excluded.name, city = excluded.city, category = excluded.category,
         score = excluded.score, level = excluded.level, week_pct = excluded.week_pct, month_pct = excluded.month_pct, reasons = excluded.reasons,
         signals = excluded.signals, source_name = excluded.source_name, source_url = excluded.source_url, first_seen_at = excluded.first_seen_at,
         computed_at = excluded.computed_at, expires_at = excluded.expires_at, synced_at = now()`,
      [
        id, text(h.placeId), name, text(h.city, 120), text(h.category, 60), clamp(score, 0, 100), text(h.level, 40), numOrNull(h.trend?.weekPct), numOrNull(h.trend?.monthPct),
        (Array.isArray(h.reasons) ? h.reasons : []).map((r) => text(r, 200)).filter(Boolean).slice(0, 6), JSON.stringify(signals), text(h.sourceName, 120),
        webUrl(h.sourceUrl), isoOrNull(h.firstSeenAt), computedAt, isoOrNull(h.expiresAt),
      ],
    );
    await db.query(
      `insert into hot_place_days (id, day, score) values ($1, ($2::timestamptz at time zone 'UTC')::date, $3)
       on conflict (id, day) do update set score = excluded.score`,
      [id, computedAt, clamp(score, 0, 100)],
    );
    stored += 1;
  }
  return stored;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
/** A day that exists, as YYYY-MM-DD. */
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && isoOrNull(v)?.toISOString().slice(0, 10) === v;
/** A month that exists, as YYYY-MM. */
export const isMonth = (v: unknown): v is string => typeof v === 'string' && isDay(`${v}-01`);

export type Recurrence = (
  | { kind: 'weekly'; weekday: number } // 0 = Sunday
  // Something that runs for days or weeks, such as an exhibition, also has a last day, and the days of
  // the week it's open when that isn't every day.
  | { kind: 'once'; date: string; lastDate?: string; weekdays?: number[] }
) & {
  startTime: string | null;
  endTime: string | null;
  /** Dates when it's off although the rest says otherwise. */
  notOn?: string[];
  /** Dates for which a page lists a weekly night. Only then is it on over the holidays. */
  listedOn?: string[];
};

/** The two kinds of event the console can place on a calendar. Null for anything else. */
export function parseRecurrence(v: unknown): Recurrence | null {
  const r = (v ?? {}) as Record<string, unknown>;
  const time = (x: unknown) => (typeof x === 'string' && HHMM.test(x) ? x : null);
  const [notOn, listedOn] = [r.notOn, r.listedOn].map((days: unknown) => (Array.isArray(days) ? days.filter(isDay) : []));
  const at = { startTime: time(r.startTime), endTime: time(r.endTime), ...(notOn!.length && { notOn }), ...(listedOn!.length && { listedOn }) };
  if (r.kind === 'weekly' && Number.isInteger(r.weekday) && Number(r.weekday) >= 0 && Number(r.weekday) <= 6) return { kind: 'weekly', weekday: Number(r.weekday), ...at };
  if (r.kind !== 'once' || !isDay(r.date)) return null;
  if (!isDay(r.lastDate) || r.lastDate <= r.date) return { kind: 'once', date: r.date, ...at };
  const named: unknown[] = Array.isArray(r.weekdays) ? r.weekdays : [];
  const weekdays = [0, 1, 2, 3, 4, 5, 6].filter((d) => named.includes(d));
  return { kind: 'once', date: r.date, lastDate: r.lastDate, ...(weekdays.length && weekdays.length < 7 ? { weekdays } : {}), ...at };
}

export async function upsertLocalEvents(db: Queryable, events: ApiLocalEvent[]) {
  let stored = 0;
  for (const e of events) {
    const id = text(e.id);
    const placeName = text(e.placeName);
    const title = text(e.title);
    const recurrence = parseRecurrence(e.recurrence);
    if (!id || !placeName || !title || !recurrence) continue;
    const confidence = numOrNull(e.confidence);
    await db.query(
      `insert into local_events (id, place_id, place_name, city, title, category, recurrence, time_zone, source, source_name, source_url, confidence,
         last_verified_at, expires_at, hidden, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15, now())
       on conflict (id) do update set place_id = excluded.place_id, place_name = excluded.place_name, city = excluded.city, title = excluded.title,
         category = excluded.category, recurrence = excluded.recurrence, time_zone = excluded.time_zone, source = excluded.source,
         source_name = excluded.source_name, source_url = excluded.source_url, confidence = excluded.confidence, last_verified_at = excluded.last_verified_at,
         expires_at = excluded.expires_at, hidden = excluded.hidden, synced_at = now()`,
      [
        id, text(e.placeId), placeName, text(e.city, 120), title, text(e.category, 60), recurrence, text(e.timeZone, 60), text(e.source, 60),
        text(e.sourceName, 120), webUrl(e.sourceUrl), confidence === null ? null : clamp(confidence, 0, 1), isoOrNull(e.lastVerifiedAt), isoOrNull(e.expiresAt), e.hidden === true,
      ],
    );
    stored += 1;
  }
  return stored;
}

export async function insertJobRuns(db: Queryable, rows: ApiJobRun[]) {
  const runs = rows.filter((r) => r.id && r.job && isoOrNull(r.occurredAt));
  if (!runs.length) return 0;
  const res = await db.query(
    `insert into job_runs (id, job, occurred_at, duration_ms, ok, items_read, items_written, cost_usd, error)
     select * from unnest($1::text[], $2::text[], $3::timestamptz[], $4::float8[], $5::bool[], $6::int[], $7::int[], $8::numeric[], $9::text[])
     on conflict (id) do nothing`,
    [runs.map((r) => r.id), runs.map((r) => r.job), runs.map((r) => isoOrNull(r.occurredAt)), runs.map((r) => num(r.durationMs)), runs.map((r) => r.ok ?? !r.error),
      runs.map((r) => count(r.itemsRead)), runs.map((r) => count(r.itemsWritten)), runs.map((r) => Math.max(0, num(r.costUsd))), runs.map((r) => text(r.error, 500))],
  );
  return res.rowCount ?? 0;
}

/** Keeps { key: count } pairs, dropping anything that isn't a number. */
const counts = (v: unknown): Record<string, number> =>
  Object.fromEntries(Object.entries((v ?? {}) as Record<string, unknown>).filter(([, n]) => typeof n === 'number' && Number.isFinite(n)).map(([k, n]) => [k, count(n)]));

/** Today's totals keep growing, so a day that is already here is replaced. */
export async function upsertAlertDays(db: Queryable, days: ApiAlertDay[]) {
  let stored = 0;
  for (const d of days) {
    if (!isDay(d.day)) continue;
    const settings = Object.fromEntries(Object.entries(d.settings ?? {}).map(([k, v]) => [k, counts(v)]));
    await db.query(
      `insert into alert_days (day, updated_at, users_on, sessions, minutes_on, muted, sent, opened, ended, settings, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       on conflict (day) do update set updated_at = excluded.updated_at, users_on = excluded.users_on, sessions = excluded.sessions,
         minutes_on = excluded.minutes_on, muted = excluded.muted, sent = excluded.sent, opened = excluded.opened, ended = excluded.ended,
         settings = excluded.settings, synced_at = now()`,
      [d.day, isoOrNull(d.updatedAt), count(d.usersOn), count(d.sessions), count(d.minutesOn), count(d.muted), counts(d.sent), counts(d.opened), counts(d.ended), settings],
    );
    stored += 1;
  }
  return stored;
}

export async function insertTimings(db: Queryable, rows: ApiTiming[]) {
  const ok = rows.filter((r) => r.id && r.action && isoOrNull(r.occurredAt) && num(r.durationMs, -1) >= 0);
  if (!ok.length) return 0;
  const res = await db.query(
    `insert into app_timings (id, occurred_at, action, duration_ms, release, cache, network)
     select * from unnest($1::text[], $2::timestamptz[], $3::text[], $4::float8[], $5::text[], $6::text[], $7::text[])
     on conflict (id) do nothing`,
    [ok.map((r) => r.id), ok.map((r) => new Date(r.occurredAt)), ok.map((r) => r.action.slice(0, 60)), ok.map((r) => r.durationMs),
      ok.map((r) => text(r.release, 40)), ok.map((r) => text(r.cache, 20)), ok.map((r) => text(r.network, 20))],
  );
  return res.rowCount ?? 0;
}

/**
 * What people did in the app, step by step. Today's reports are read again on every sync, and a phone that got no
 * answer sends its steps twice, so a step that is already here stays as it is.
 */
export async function insertJourneys(db: Queryable, reports: ApiJourney[]) {
  const oldest = daysBefore(new Date().toISOString().slice(0, 10), JOURNEY_DAYS);
  const kept = reports.filter((r) => r.journey && !r.deleted && r.began && isDay(r.startedOn) && r.startedOn >= oldest);
  const journeys = [...new Map(kept.map((r) => [r.journey, r])).values()];
  if (journeys.length) {
    await db.query(
      `insert into journeys (id, began, started_on, release) select * from unnest($1::text[], $2::text[], $3::date[], $4::text[])
       on conflict (id) do update set release = excluded.release where journeys.release is distinct from excluded.release`,
      [journeys.map((r) => r.journey), journeys.map((r) => r.began), journeys.map((r) => r.startedOn), journeys.map((r) => text(r.release, 40))],
    );
  }
  const steps = kept.flatMap((r) => (Array.isArray(r.steps) ? r.steps : []).filter((s) => text(s?.step) && num(s.n) >= 1).map((s) => ({ ...s, journey: r.journey })));
  const res = steps.length ? await db.query(
    `insert into journey_steps (journey, n, at_seconds, visit, day, used, screen, step, detail)
     select * from unnest($1::text[], $2::int[], $3::int[], $4::int[], $5::int[], $6::int[], $7::text[], $8::text[], $9::text[])
     on conflict (journey, n) do nothing`,
    [steps.map((s) => s.journey), steps.map((s) => count(s.n)), steps.map((s) => count(s.at)), steps.map((s) => count(s.visit ?? 1)), steps.map((s) => count(s.day)),
      steps.map((s) => (numOrNull(s.used) === null ? null : count(s.used))), steps.map((s) => text(s.screen, 40)), steps.map((s) => text(s.step, 80)), steps.map((s) => text(s.detail, 40))],
  ) : null;
  const deleted = reports.filter((r) => r.journey && r.deleted).map((r) => r.journey);
  if (deleted.length) await db.query('delete from journeys where id = any($1::text[])', [deleted]);
  return res?.rowCount ?? 0;
}

/** What each batch of guides made and cost. It has everything about one at once, so a batch that is already here is replaced. */
export async function upsertGuideBatches(db: Queryable, batches: ApiGuideBatch[]) {
  let stored = 0;
  for (const b of batches) {
    const endedAt = isoOrNull(b.endedAt);
    if (!b.id || !endedAt) continue;
    const cities = (Array.isArray(b.cities) ? b.cities : [])
      .map((c) => ({ city: text(c?.city, 200), guides: count(c?.guides) }))
      .filter((c) => c.city && c.guides)
      .sort((x, y) => y.guides - x.guides);
    await db.query(
      `insert into guide_batches (id, started_at, ended_at, guides, left_out, failed, cost_usd, model, prompt_version, cities, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       on conflict (id) do update set started_at = excluded.started_at, ended_at = excluded.ended_at, guides = excluded.guides,
         left_out = excluded.left_out, failed = excluded.failed, cost_usd = excluded.cost_usd, model = excluded.model,
         prompt_version = excluded.prompt_version, cities = excluded.cities, synced_at = now()`,
      [
        b.id, isoOrNull(b.startedAt), endedAt, count(b.guides), count(b.leftOut), count(b.failed), Math.max(0, num(b.costUsd)),
        text(b.model, 100), text(b.promptVersion, 20), JSON.stringify(cities),
      ],
    );
    stored += 1;
  }
  return stored;
}

/** What people used per month. The current month keeps growing, so a row that is already here is replaced. */
export async function upsertTokenMonths(db: Queryable, months: ApiTokenMonth[]) {
  let stored = 0;
  for (const m of months) {
    if (!m.uid || !isMonth(m.month)) continue;
    const days = Object.fromEntries(Object.entries(m.days ?? {}).filter(([d]) => isDay(d) && d.startsWith(m.month)).map(([d, n]) => [d, amount(n)]));
    const actions = Object.fromEntries(
      Object.entries(m.actions ?? {}).map(([action, a]) => [
        action.slice(0, 60), { new: count(a?.new), saved: count(a?.saved), tokens: amount(a?.tokens), costUsd: amount(a?.costUsd), savedUsd: amount(a?.savedUsd) },
      ]),
    );
    await db.query(
      `insert into token_months (uid, month, used, cost_usd, saved_usd, limit_reached_at, updated_at, days, actions, synced_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9, now())
       on conflict (uid, month) do update set used = excluded.used, cost_usd = excluded.cost_usd, saved_usd = excluded.saved_usd,
         limit_reached_at = excluded.limit_reached_at, updated_at = excluded.updated_at, days = excluded.days, actions = excluded.actions, synced_at = now()`,
      [m.uid, m.month, amount(m.used), amount(m.costUsd), amount(m.savedUsd), isoOrNull(m.limitReachedAt), isoOrNull(m.updatedAt), days, actions],
    );
    stored += 1;
  }
  return stored;
}

/** What comes with each plan and what there is to buy, or null when the answer doesn't say. */
function tokenSystem({ version, usdPerToken, startTokens, plans, packs }: Record<string, unknown>): Settings['token_system'] | null {
  const offers = (list: unknown) => (Array.isArray(list) ? (list as Record<string, unknown>[]) : []).flatMap((o): [unknown, Offer][] =>
    numOrNull(o?.tokens) === null ? [] : [[o.plan, { name: text(o.name, 60) ?? `${num(o.tokens)} tokens`, tokens: amount(o.tokens), usd: amount(o.usd) }]]);
  const known = Object.fromEntries(offers(plans).filter(([plan]) => PLANS.some((p) => p === plan))) as Settings['token_system']['plans'];
  if (!numOrNull(usdPerToken) || !known.free) return null;
  return { version: String(version ?? ''), usdPerToken: amount(usdPerToken), startTokens: amount(startTokens), plans: known, packs: offers(packs).map(([, pack]) => pack) };
}

/** How many tokens each action takes, and how many people get. It comes in one piece, so it replaces what was there. */
export async function replaceTokenPrices(db: Queryable, prices: ApiTokenPrice[], body: Record<string, unknown> = {}) {
  await setSetting('token_system', tokenSystem(body), db);
  const known = prices.filter((p, i) => p.action && numOrNull(p.tokens) !== null && prices.findIndex((o) => o.action === p.action) === i);
  await db.query('delete from token_prices');
  for (const [position, p] of known.entries()) {
    await db.query('insert into token_prices (action, position, label, tokens, usd, basis) values ($1,$2,$3,$4,$5,$6)', [
      p.action, position, text(p.label, 80) ?? p.action, Math.max(0, num(p.tokens)), Math.max(0, num(p.usd)), text(p.basis, 400),
    ]);
  }
  return known.length;
}

/** What the signs give and what a score leads to, or null as long as the backend has no such rules. */
function riskRules(v: unknown): Settings['risk_rules'] | null {
  const { points, most, levels, blockNeeds } = (v ?? {}) as { points?: Record<string, unknown>; most?: unknown; levels?: Record<string, unknown>; blockNeeds?: unknown };
  const numbers = (map: unknown) => Object.fromEntries(Object.entries(map ?? {}).filter((e): e is [string, number] => numOrNull(e[1]) !== null));
  const [check, block, review] = [levels?.check, levels?.block, levels?.review].map(numOrNull);
  if (!points || !check || !block || !review) return null;
  return { points: Object.fromEntries(Object.entries(points).map(([sign, steps]) => [sign, numbers(steps)])), most: numbers(most), levels: { check, block, review }, blockNeeds: num(blockNeeds) };
}

/** Everyone's risk score, and the rules that came with them. */
export async function upsertRisks(db: Queryable, accounts: ApiRisk[], body: Record<string, unknown> = {}) {
  await setSetting('risk_rules', riskRules(body.rules), db);
  const read = (s: ApiRiskScore) => ({
    score: clamp(num(s.score), 0, 100),
    level: text(s.level, 20) ?? 'none',
    reasons: (Array.isArray(s.reasons) ? s.reasons : [])
      .map((r) => ({ sign: text(r?.sign, 60), points: num(r?.points), text: text(r?.text), on: isDay(r?.on) ? r.on : null }))
      .filter((r) => r.sign && r.text)
      .slice(0, 30),
  });
  const known = accounts.filter((a) => a.uid && isoOrNull(a.seenAt)).map((a) => {
    const highest = a.highest && isDay(a.highest.on) ? { ...read(a.highest), on: a.highest.on } : { ...read(a), on: isoOrNull(a.seenAt)!.toISOString().slice(0, 10) };
    return { uid: a.uid, seenAt: isoOrNull(a.seenAt), ...read(a), highest };
  });
  const col = <T>(f: (a: (typeof known)[number]) => T) => known.map(f);
  const res = await db.query(
    `insert into risk_scores (uid, seen_at, score, level, reasons, highest_score, highest_level, highest_reasons, highest_on, synced_at)
     select *, now() from unnest($1::text[], $2::timestamptz[], $3::float8[], $4::text[], $5::jsonb[], $6::float8[], $7::text[], $8::jsonb[], $9::date[])
     on conflict (uid) do update set seen_at = excluded.seen_at, score = excluded.score, level = excluded.level, reasons = excluded.reasons,
       highest_score = excluded.highest_score, highest_level = excluded.highest_level, highest_reasons = excluded.highest_reasons,
       highest_on = excluded.highest_on, synced_at = now()`,
    [
      col((a) => a.uid), col((a) => a.seenAt), col((a) => a.score), col((a) => a.level), col((a) => JSON.stringify(a.reasons)),
      col((a) => a.highest.score), col((a) => a.highest.level), col((a) => JSON.stringify(a.highest.reasons)), col((a) => a.highest.on),
    ],
  );
  return res.rowCount ?? 0;
}

// ---------- The streams ----------

interface StreamDef {
  label: string;
  path: string;
  /** Name of the list in the answer. */
  rows: string;
  pageSize: number;
  /**
   * cursor:  only new rows, from where the last sync stopped.
   * all:     everything, every time, because rows change in place.
   * replace: everything, and rows that are gone from the backend are deleted here too.
   * days:    one row per day, from two days back, because the latest days are still filling up.
   * months:  one row per person and month, from the month before the last one read, for the same reason.
   */
  mode: 'cursor' | 'all' | 'replace' | 'days' | 'months';
  /** Where its rows are kept. */
  table: string;
  /** For `replace`: what tells them apart, there and in the answer, when it isn't `id`. */
  key?: string;
  /** `body` is the whole answer, for the few that say more than their list. */
  write: (db: Queryable, rows: never[], body: Record<string, unknown>) => Promise<number>;
  /** Added after the first backend release: 404 means "not deployed yet". */
  optional?: boolean;
}

export const STREAMS = {
  users: { label: 'Users', path: '/users', rows: 'users', pageSize: 100, mode: 'all', table: 'app_users', write: upsertUsers },
  usage: { label: 'Paid calls', path: '/usage', rows: 'events', pageSize: 500, mode: 'cursor', table: 'usage_events', write: insertUsage },
  audit: { label: 'Account events', path: '/audit', rows: 'events', pageSize: 500, mode: 'cursor', table: 'app_audit_events', write: insertAppAudit },
  traces: { label: 'Traces', path: '/traces', rows: 'events', pageSize: 100, mode: 'cursor', table: 'traces', write: insertTraces, optional: true },
  jobs: { label: 'Background jobs', path: '/jobs', rows: 'events', pageSize: 200, mode: 'cursor', table: 'job_runs', write: insertJobRuns, optional: true },
  hot: { label: 'Trending places', path: '/hot', rows: 'places', pageSize: 200, mode: 'replace', table: 'hot_places', write: upsertHotPlaces, optional: true },
  events: { label: 'Local events', path: '/local-events', rows: 'events', pageSize: 200, mode: 'replace', table: 'local_events', write: upsertLocalEvents, optional: true },
  alerts: { label: 'Walking alerts', path: '/alert-stats', rows: 'days', pageSize: 100, mode: 'days', table: 'alert_days', write: upsertAlertDays, optional: true },
  batches: { label: 'Batches of guides', path: '/guides/batches', rows: 'batches', pageSize: 200, mode: 'replace', table: 'guide_batches', write: upsertGuideBatches, optional: true },
  tokens: { label: 'Monthly token counts', path: '/tokens', rows: 'months', pageSize: 200, mode: 'months', table: 'token_months', write: upsertTokenMonths, optional: true },
  prices: { label: 'Token prices', path: '/token-prices', rows: 'actions', pageSize: 200, mode: 'all', table: 'token_prices', write: replaceTokenPrices, optional: true },
  risk: { label: 'Risk scores', path: '/risk', rows: 'accounts', pageSize: 200, mode: 'replace', table: 'risk_scores', key: 'uid', write: upsertRisks, optional: true },
  timings: { label: 'App speed', path: '/timings', rows: 'events', pageSize: 500, mode: 'cursor', table: 'app_timings', write: insertTimings, optional: true },
  journeys: { label: 'Steps in the app', path: '/journeys', rows: 'events', pageSize: 100, mode: 'cursor', table: 'journey_steps', write: insertJourneys, optional: true },
} as const satisfies Record<string, StreamDef>;

export type Stream = keyof typeof STREAMS;
export const STREAM_NAMES = Object.keys(STREAMS) as Stream[];

/** Stored as a stream's last_error when the backend answers 404 for it. A state to show, not a failure. */
export const NOT_DEPLOYED = 'Not in the deployed World Guide backend yet.';

/**
 * World Guide's backend, if one is connected. A demo database has none, whatever the settings say: its personas
 * sign in without a password, so nothing real may be in their reach.
 */
export const liveBackend = async () => ((await getSetting('demo_data')) ? null : WorldGuideApi.fromEnv());

const DEMO_DATABASE = 'This database holds demo data, and real people don’t belong next to made-up ones. Use an empty database for the real data (docs/SETUP.md).';

/** Rows stored per stream. Streams the backend doesn't have yet are left out. */
export type SyncResult = Partial<Record<Stream, number>> & { error?: string };

/**
 * Rows are in the order things started, and are written when they finish: a guide that takes a minute
 * arrives behind quicker ones that began after it. Longer than anything takes, so a cursor older than
 * this has nothing left to come before it.
 */
const SETTLED_MS = 10 * 60_000;

const daysBefore = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/** Rows for a stretch of time, which the last one or two may still change in. */
const PERIODS = {
  days: { of: (row: unknown) => (row as ApiAlertDay)?.day, is: isDay, before: (day: string) => daysBefore(day, 2) },
  months: { of: (row: unknown) => (row as ApiTokenMonth)?.month, is: isMonth, before: (month: string) => daysBefore(`${month}-01`, 1).slice(0, 7) },
};

async function pullStream(api: WorldGuideApi, stream: Stream, maxPages: number): Promise<number> {
  const def: StreamDef = STREAMS[stream];
  const key = def.key ?? 'id';
  const period = def.mode === 'days' || def.mode === 'months' ? PERIODS[def.mode] : null;
  const resumes = def.mode === 'cursor' || period !== null;
  const saved = resumes ? (await one<{ cursor: string | null }>('select cursor from sync_state where stream = $1', [stream]))?.cursor ?? null : null;
  let cursor = saved && period ? period.before(saved) : saved;
  let lastGood = saved;
  let stored = 0;
  let complete = false;
  const seen: string[] = [];
  for (let i = 0; i < maxPages; i++) {
    const page = await api.page(def.path, def.rows, cursor, def.pageSize);
    stored += await changeData(async (db) => {
      // Someone can fill the database with demo data while a sync is running.
      if (await getSetting('demo_data', db)) throw new Error(DEMO_DATABASE);
      return def.write(db, page.rows as never[], page.body);
    });
    if (def.mode === 'replace') seen.push(...(page.rows as Record<string, unknown>[]).map((r) => String(r?.[key] ?? '')));
    if (period) {
      const last = page.rows.map(period.of).filter(period.is).sort().at(-1);
      if (last && (!lastGood || last > lastGood)) lastGood = last;
    } else if (page.nextCursor) {
      const last = isoOrNull((page.rows.at(-1) as { occurredAt?: string } | undefined)?.occurredAt);
      if (!last || last.getTime() < Date.now() - SETTLED_MS) lastGood = page.nextCursor;
    }
    if (!page.nextCursor || page.rows.length === 0) {
      complete = true;
      break;
    }
    cursor = page.nextCursor;
  }
  // Only after reading the whole list: a cut-off read must not look like places having gone.
  if (def.mode === 'replace' && complete) await query(`delete from ${def.table} where not (${key} = any($1::text[]))`, [seen]);
  if (stream === 'hot' && complete) await query(`delete from hot_place_days where day < (now() at time zone 'UTC')::date - 90`);
  await query(
    `insert into sync_state (stream, cursor, last_run_at, last_ok_at, last_error, rows_total)
     values ($1, $2, now(), now(), null, (select count(*) from ${def.table}))
     on conflict (stream) do update set cursor = excluded.cursor, last_run_at = now(), last_ok_at = now(), last_error = null, rows_total = excluded.rows_total`,
    [stream, resumes ? lastGood : null],
  );
  return stored;
}

const noteError = (stream: Stream, message: string) =>
  query(
    `insert into sync_state (stream, last_run_at, last_error) values ($1, now(), $2)
     on conflict (stream) do update set last_run_at = now(), last_error = excluded.last_error`,
    [stream, message],
  );

/** Pulls every stream until its cursor is exhausted. One failing stream doesn't keep the others from updating. */
export async function syncWorldGuide(
  api: WorldGuideApi,
  actor: Pick<AuditEntry, 'actorType' | 'actorId' | 'actorName'>,
  opts: { maxPages?: number } = {},
): Promise<SyncResult> {
  const done = (result: SyncResult, forgotten = 0) =>
    recordAudit({
      ...actor,
      action: 'sync.run',
      outcome: result.error ? 'failure' : 'success',
      targetType: 'world_guide',
      targetName: 'World Guide backend',
      details: { ...result, ...(forgotten ? { tracesForgotten: forgotten } : {}) },
    }).then(() => result);
  if (await getSetting('demo_data')) return done({ error: DEMO_DATABASE });

  const result: SyncResult = {};
  const errors: string[] = [];
  let answered = false;
  for (const stream of STREAM_NAMES) {
    try {
      result[stream] = await pullStream(api, stream, opts.maxPages ?? 200);
      answered = true;
    } catch (err) {
      const status = err instanceof WorldGuideApiError ? err.status : null;
      answered ||= status !== 0;
      if (status === 404 && (STREAMS[stream] as StreamDef).optional) {
        await noteError(stream, NOT_DEPLOYED);
        continue;
      }
      const message = err instanceof Error ? err.message : String(err);
      if (message === DEMO_DATABASE) return done({ error: message });
      errors.push(message);
      await noteError(stream, message);
      // A refused key or an unreachable backend is the same for every stream: stop asking. Once something
      // has answered, silence is this stream being slow, and the ones after it still get their turn.
      if (status === 401 || status === 403 || !answered) break;
    }
  }
  if (errors.length) result.error = errors.join(' · ');
  // Whatever the backend answered: what is due to be forgotten doesn't wait for it.
  const forgotten = await changeData(async (db) => {
    await finishDeletions(db);
    return forgetOldTraces(db);
  });
  await query('delete from app_timings where occurred_at < now() - make_interval(days => $1)', [TIMING_DAYS]);
  await query(`delete from journeys where started_on < (now() at time zone 'UTC')::date - $1::int`, [JOURNEY_DAYS]);
  return done(result, forgotten);
}

/**
 * "Synced 3 users, 12 paid calls", for people. An error is always masked here: this answer is still on the page
 * after someone turns privacy mode on. Settings and the audit log have all of it for those who may read it.
 */
export function describeSync(r: SyncResult): string {
  if (r.error) return `Sync failed: ${mask(r.error, 'message')}`;
  const parts = STREAM_NAMES.filter((s) => r[s]).map((s) => `${r[s]!.toLocaleString('en-US')} ${STREAMS[s].label.toLowerCase()}`);
  return parts.length ? `Synced ${parts.join(', ')}` : 'Nothing new since the last sync';
}

export interface StreamStatus {
  stream: Stream;
  last_run_at: Date | null;
  last_ok_at: Date | null;
  last_error: string | null;
  rows_total: number;
}

export const syncStatus = () => query<StreamStatus>('select stream, last_run_at, last_ok_at, last_error, rows_total from sync_state order by stream');
