// Fictional OpenTelemetry traces for the demo dataset, shaped exactly like the backend's
// (world-tour-guide docs/tracing.md). Built from the usage rows already in the database, so each
// generated guide's trace has the same request id, user, place, tier and token counts as its cost
// rows. Adds cache hits, free-tier rejections, best-effort step failures (Wikipedia timeouts,
// ElevenLabs 429s), failed generations, and a two-day "the model was slow" incident for the charts.
//
// The last days run on release 2.0.0, which does side by side what the release before it did one step
// at a time, so the before and after comparison has something to compare. The numbers are made up:
// they show how the screens work, not how fast World Guide is.
import type { Pool, PoolClient } from 'pg';
import { milestonesOf, type ApiTrace } from '../src/lib/worldguide';
import { helpers, rng } from './usage-gen';

/** Every generated trace's service revision ends like this, so `--clear` removes only demo traces. */
export const DEMO_REVISIONS = '%-demo';
/** Release 2.0.0 went out this many days ago. */
export const FAST_DAYS = 8;
export const FAST_RELEASE = '2.0.0';

type Attrs = Record<string, string | number | boolean | string[]>;
interface GenSpan {
  spanId: string;
  parentSpanId: string | null;
  name: string;
  kind: string;
  step: string | null;
  depth: number;
  start: number;
  duration: number;
  status: 'ok' | 'error' | 'unset';
  message: string | null;
  attributes: Attrs;
  events: { name: string; offsetMs: number; attributes: Attrs }[];
}
interface GenTrace {
  id: string;
  at: Date;
  route: string;
  status: 'ok' | 'error';
  code: number;
  duration: number;
  uid: string;
  requestId: string | null;
  placeId: string;
  cache: 'hit' | 'miss' | null;
  tier: string | null;
  model: string | null;
  spans: GenSpan[];
  /** Null before releases were recorded. */
  release: string | null;
  milestones?: ApiTrace['milestones'];
}

interface UsageRequest {
  request_id: string;
  uid: string;
  at: Date;
  place_id: string;
  tier: string | null;
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
  tts_model: string | null;
  characters: number;
  tts_requests: number;
}

const hex = (rand: () => number, bytes: number) => Array.from({ length: bytes }, () => Math.floor(rand() * 256).toString(16).padStart(2, '0')).join('');
const r2 = (n: number) => Math.round(n * 100) / 100;

export function buildDemoTraces(requests: UsageRequest[], uids: string[], rand: () => number, { now = Date.now(), days = 60 } = {}) {
  const { between, int, pick } = helpers(rand);
  const traces: GenTrace[] = [];
  // A two-day window where the model answered slowly and failed more often.
  const incidentStart = now - 11 * 86_400_000;
  const incidentEnd = incidentStart + 2 * 86_400_000;
  const shipped = now - FAST_DAYS * 86_400_000;

  function trace(opts: { at: Date; uid: string; placeId: string; stream: boolean; requestId?: string | null }) {
    const fast = opts.at.getTime() >= shipped;
    const id = hex(rand, 16);
    const rootId = hex(rand, 8);
    const spans: GenSpan[] = [];
    let cursor = between(0.3, 1.2);
    const add = (s: Partial<GenSpan> & { name: string; duration: number; start?: number; parent?: string; depth?: number }) => {
      const span: GenSpan = {
        spanId: hex(rand, 8), parentSpanId: s.parent ?? rootId, name: s.name, kind: s.kind ?? 'internal', step: s.step ?? null,
        depth: s.depth ?? 1, start: r2(s.start ?? cursor), duration: r2(s.duration), status: s.status ?? 'unset',
        message: s.message ?? null, attributes: s.attributes ?? {}, events: s.events ?? [],
      };
      if (span.step) span.attributes['wg.step'] = span.step;
      spans.push(span);
      return span;
    };
    /** firebase-admin's own Firestore spans, nested under a step like the real ones. */
    const firestoreInternals = (parent: GenSpan, transaction: boolean) => {
      const get = Math.min(parent.duration * 0.55, between(5, 18));
      add({ name: 'DocumentReference.Get', parent: parent.spanId, depth: 2, start: parent.start + 0.4, duration: get });
      if (transaction) {
        const tx = add({ name: 'Transaction.Run', parent: parent.spanId, depth: 2, start: parent.start + get + 0.8, duration: Math.max(4, parent.duration - get - 1.5) });
        add({ name: 'Transaction.Commit', parent: tx.spanId, depth: 3, start: tx.start + tx.duration * 0.5, duration: tx.duration * 0.45 });
      }
    };
    const route = opts.stream ? '/streamPlaceContent' : '/getPlaceContent';
    const t: GenTrace = {
      id, at: opts.at, route, status: 'ok', code: 200, duration: 0, uid: opts.uid, requestId: opts.requestId ?? null,
      placeId: opts.placeId, cache: null, tier: null, model: null, spans, release: fast ? FAST_RELEASE : null,
    };
    const root: GenSpan = {
      spanId: rootId, parentSpanId: null, name: `POST ${route}`, kind: 'server', step: 'request', depth: 0, start: 0, duration: 0,
      status: 'unset', message: null, attributes: { 'http.request.method': 'POST', 'http.route': route, 'wg.route': route.slice(1), 'user.id': opts.uid, 'wg.place_id': opts.placeId }, events: [],
    };
    spans.push(root);
    const auth = add({ name: 'auth.verify', step: 'auth', duration: fast ? between(2, 8) : between(6, 22) });
    cursor = auth.start + auth.duration + 0.3;
    return { t, root, add, firestoreInternals, fast, at: () => cursor, move: (to: number) => { cursor = to; } };
  }

  /** The limits and the cache lookup: one after the other in the old release, all at once in the new one. */
  function open(b: ReturnType<typeof trace>, hit: boolean) {
    if (!b.fast) {
      meter(b, 'request');
      cacheGet(b, hit);
      if (!hit) meter(b, 'generation');
      return;
    }
    const limits = b.add({ name: 'metering', step: 'metering', duration: between(16, 44), attributes: { 'wg.subscribed': false } });
    b.firestoreInternals(limits, true);
    const lookup = b.add({
      name: 'firestore.get places', step: 'cache', kind: 'client', start: 0.4, duration: between(6, 24),
      attributes: { 'db.system.name': 'firestore', 'db.collection.name': 'places', 'wg.cache': hit ? 'hit' : 'miss' },
    });
    b.firestoreInternals(lookup, false);
    b.root.attributes['wg.cache'] = hit ? 'hit' : 'miss';
    b.t.cache = hit ? 'hit' : 'miss';
    // The limits are known after the first half of their transaction. Saving the charge can wait.
    const allowed = Math.max(limits.start + limits.duration * 0.5, lookup.start + lookup.duration) + 0.3;
    if (hit) {
      b.root.events.push({ name: 'wg.first_byte', offsetMs: r2(allowed), attributes: {} });
      b.t.milestones = { firstWordsMs: r2(allowed), photosMs: null, firstAudioMs: null, guideMs: r2(allowed) };
    }
    b.move(Math.max(allowed, limits.start + limits.duration) + 0.3);
  }

  function finish(b: ReturnType<typeof trace>, end: number, code = 200, error = false) {
    const write = between(12, 45); // the trace write the backend waits for
    b.root.duration = r2(end + write);
    b.root.attributes['http.response.status_code'] = code;
    b.t.duration = b.root.duration;
    b.t.code = code;
    if (error || code >= 500) {
      b.t.status = 'error';
      b.root.status = 'error';
      b.root.attributes['error.type'] = String(b.root.attributes['error.type'] ?? 'Error');
    }
    traces.push(b.t);
  }

  function meter(b: ReturnType<typeof trace>, phase: 'request' | 'generation') {
    const span = b.add({ name: `metering.${phase}`, step: 'metering', duration: phase === 'request' ? between(22, 70) : between(14, 38), attributes: { 'wg.subscribed': false } });
    b.firestoreInternals(span, true);
    b.move(span.start + span.duration + 0.4);
    return span;
  }

  function cacheGet(b: ReturnType<typeof trace>, hit: boolean) {
    const span = b.add({ name: 'firestore.get places', step: 'cache', kind: 'client', duration: between(6, 26), attributes: { 'db.system.name': 'firestore', 'db.collection.name': 'places', 'wg.cache': hit ? 'hit' : 'miss' } });
    b.firestoreInternals(span, false);
    b.root.attributes['wg.cache'] = hit ? 'hit' : 'miss';
    b.t.cache = hit ? 'hit' : 'miss';
    b.move(span.start + span.duration + 0.4);
  }

  function http(b: ReturnType<typeof trace>, step: string, host: string, path: string, dur: number, parent?: GenSpan, status = 200, method = 'GET') {
    const span = b.add({
      name: `${method} ${host}`, step, kind: 'client', duration: dur, parent: parent?.spanId, depth: parent ? parent.depth + 1 : 1,
      start: parent ? undefined : b.at(),
      attributes: { 'http.request.method': method, 'server.address': host, 'url.path': path, 'http.response.status_code': status },
    });
    if (status >= 400) { span.status = 'error'; span.message = `HTTP ${status}`; span.attributes['error.type'] = String(status); }
    return span;
  }

  // ---- Generated guides (one per usage request id) ----
  for (const u of requests) {
    const at = u.at.getTime();
    const incident = at >= incidentStart && at < incidentEnd;
    const stream = rand() < 0.72;
    const b = trace({ at: new Date(at - 800), uid: u.uid, placeId: u.place_id, stream, requestId: u.request_id });
    b.root.attributes['wg.request_id'] = u.request_id;
    open(b, false);
    const tier = u.tier ?? 'standard';
    b.root.attributes['wg.tier'] = tier;
    b.t.tier = tier;

    const places = http(b, 'places', 'places.googleapis.com', `/v1/places/${u.place_id}`, between(110, 340));
    if (!b.fast) b.move(places.start + places.duration + 0.5);

    const wikiTimeout = rand() < 0.04;
    const wikiSlow = b.fast ? between(1480, 1520) : between(5000, 8000); // the new release gives up sooner
    const wiki = b.add({ name: 'wikipedia.grounding', step: 'wikipedia', duration: wikiTimeout ? wikiSlow : between(220, 880), attributes: { 'wg.wikipedia.found': !wikiTimeout && rand() < 0.78 } });
    if (wikiTimeout) {
      wiki.status = 'error'; wiki.message = 'The operation was aborted due to timeout'; wiki.attributes['error.type'] = 'TimeoutError';
      const g = http(b, 'wikipedia', 'en.wikipedia.org', '/w/api.php', wiki.duration - 2, wiki);
      g.status = 'error'; g.message = 'The operation was aborted due to timeout'; g.attributes['error.type'] = 'TimeoutError';
      delete g.attributes['http.response.status_code'];
      g.events.push({ name: 'exception', offsetMs: r2(g.start + g.duration), attributes: { 'exception.type': 'TimeoutError', 'exception.message': 'The operation was aborted due to timeout' } });
    } else {
      const first = http(b, 'wikipedia', 'en.wikipedia.org', '/w/api.php', wiki.duration * between(0.35, 0.5), wiki);
      first.start = r2(wiki.start + 0.6);
      const second = http(b, 'wikipedia', 'en.wikipedia.org', '/api/rest_v1/page/summary', wiki.duration * between(0.3, 0.45), wiki);
      second.start = r2(first.start + first.duration + 1);
    }
    b.move(Math.max(places.start + places.duration, wiki.start + wiki.duration) + 0.5);

    // Claude: time to first chunk, then output tokens at ~70-115 tok/s (slower during the incident).
    const slow = incident ? between(1.5, 2.3) : 1;
    const ttfc = between(380, 1100) * slow;
    const llmDur = ttfc + (u.output_tokens / between(70, 115)) * 1000 * slow;
    const llm = b.add({
      name: 'chat claude-sonnet-5-6', step: 'llm', kind: 'client', duration: llmDur,
      attributes: {
        'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'anthropic', 'gen_ai.request.model': 'claude-sonnet-5-6', 'gen_ai.response.model': 'claude-sonnet-5-6',
        'gen_ai.response.id': `msg_${hex(rand, 12)}`, 'gen_ai.response.finish_reasons': ['end_turn'],
        'gen_ai.request.stream': stream, 'gen_ai.output.type': 'json', 'server.address': 'api.anthropic.com', 'wg.prompt_version': 'v3',
        'gen_ai.usage.input_tokens': u.input_tokens, 'gen_ai.usage.cache_read.input_tokens': u.cached_tokens, 'gen_ai.usage.output_tokens': u.output_tokens,
        ...(stream ? { 'gen_ai.response.time_to_first_chunk': Math.round(ttfc) / 1000 } : {}),
      },
    });
    if (stream) llm.events.push({ name: 'gen_ai.first_chunk', offsetMs: r2(llm.start + ttfc), attributes: {} });
    b.t.model = 'claude-sonnet-5-6';
    const written = llm.start + llm.duration;
    // Photos and narration run in parallel: after the text in the old release, while it is written in the new one.
    const after = (b.fast ? llm.start : written) + 0.6;
    const photoQueries = int(1, 3);
    const photos = b.add({ name: 'photos.commons', step: 'photos', start: after, duration: 0, attributes: { 'wg.photos.count': Math.min(4, photoQueries * 2) } });
    let pc = after + 0.5;
    for (let i = 0; i < photoQueries; i++) {
      const g = http(b, 'photos', 'commons.wikimedia.org', '/w/api.php', between(160, 520), photos);
      g.start = r2(pc);
      pc += g.duration + 1;
    }
    photos.duration = r2(pc - after);

    const premium = tier === 'premium';
    const ttsModel = u.tts_model ?? (premium ? 'eleven_multilingual_v2' : 'tts-1-hd');
    const ttsStart = b.fast ? llm.start + ttfc + (llmDur - ttfc) * between(0.25, 0.4) : after;
    const tts = b.add({
      name: `text_to_speech ${ttsModel}`, step: 'tts', start: ttsStart, duration: 0,
      attributes: { 'gen_ai.operation.name': 'text_to_speech', 'gen_ai.provider.name': premium ? 'elevenlabs' : 'openai', 'gen_ai.request.model': ttsModel, 'wg.tts.characters': u.characters, 'wg.tts.chunks': Math.max(1, u.tts_requests) },
    });
    let tc = ttsStart + 0.6;
    let firstAudio: number | null = null;
    const eleven429 = premium && rand() < 0.05;
    const chunks = b.fast ? Math.max(2, Math.ceil(u.characters / 900)) : Math.max(1, u.tts_requests);
    for (let i = 0; i < chunks; i++) {
      const chars = Math.round(u.characters / chunks);
      const d = (premium ? between(2600, 6200) : between(1900, 4600)) * (chars / 3000);
      const g = premium
        ? http(b, 'tts', 'api.elevenlabs.io', '/v1/text-to-speech/21m00Tcm4TlvDq8ikWAM', eleven429 ? between(90, 240) : d, tts, eleven429 ? 429 : 200, 'POST')
        : http(b, 'tts', 'api.openai.com', '/v1/audio/speech', d, tts, 200, 'POST');
      if (b.fast) tc = Math.max(tc, ttsStart + ((written - ttsStart) * i) / (chunks - 1)); // each part as soon as its text is there
      g.start = r2(tc);
      g.attributes['wg.tts.characters'] = chars;
      tc += g.duration + 1;
      firstAudio ??= eleven429 ? null : tc;
    }
    tts.attributes['wg.tts.chunks'] = chunks;
    if (eleven429) {
      tts.status = 'error'; tts.message = 'every TTS chunk failed'; tts.attributes['error.type'] = 'no_audio';
    } else {
      const up = b.add({ name: 'storage.upload audio', step: 'storage', kind: 'client', parent: tts.spanId, depth: 2, start: tc, duration: between(140, 480), attributes: { 'server.address': 'storage.googleapis.com', 'wg.bytes': Math.round(u.characters * between(70, 95)) } });
      tc = up.start + up.duration + 0.5;
    }
    tts.duration = r2(tc - ttsStart);

    const end = Math.max(written, photos.start + photos.duration, tts.start + tts.duration) + 0.5;
    if (b.fast) {
      b.t.milestones = {
        firstWordsMs: stream ? r2(llm.start + ttfc) : r2(end), photosMs: r2(photos.start + photos.duration),
        firstAudioMs: firstAudio === null ? null : r2(firstAudio), guideMs: r2(end),
      };
    }
    const set = b.add({ name: 'firestore.set places', step: 'cache', kind: 'client', start: end, duration: between(12, 40), attributes: { 'db.system.name': 'firestore', 'db.collection.name': 'places' } });
    finish(b, set.start + set.duration + 0.3);

    // A cached guide is opened again later by other people.
    const reopen = Math.floor(Math.pow(rand(), 1.6) * 4);
    for (let i = 0; i < reopen; i++) {
      const when = at + int(1, 20 * 24) * 3600_000;
      if (when >= now) continue;
      const h = trace({ at: new Date(when), uid: pick(uids), placeId: u.place_id, stream: rand() < 0.72 });
      open(h, true);
      finish(h, h.at() + between(1, 6));
    }
  }

  // ---- Failed generations: model errors (more during the incident). No cost rows: nothing was billed. ----
  const failures = Math.round(requests.length * 0.012);
  for (let i = 0; i < failures + 14; i++) {
    const inIncident = i >= failures;
    const when = inIncident ? incidentStart + rand() * (incidentEnd - incidentStart) : now - rand() * days * 86_400_000;
    const stream = rand() < 0.72;
    const b = trace({ at: new Date(when), uid: pick(uids), placeId: `ChIJ${hex(rand, 11)}`, stream });
    open(b, false);
    const places = http(b, 'places', 'places.googleapis.com', '/v1/places/{placeId}', between(110, 340));
    b.move(places.start + places.duration + 0.5);
    const wiki = b.add({ name: 'wikipedia.grounding', step: 'wikipedia', duration: between(220, 880) });
    b.move(wiki.start + wiki.duration + 0.5);
    const timeout = rand() < 0.5;
    const llm = b.add({
      name: 'chat claude-sonnet-5-6', step: 'llm', kind: 'client', duration: timeout ? between(60_000, 75_000) : between(900, 4000), status: 'error',
      message: timeout ? 'Request timed out.' : 'The server had an error while processing your request.',
      attributes: { 'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'anthropic', 'gen_ai.request.model': 'claude-sonnet-5-6', 'gen_ai.request.stream': stream, 'server.address': 'api.anthropic.com', 'error.type': timeout ? 'APIConnectionTimeoutError' : '500' },
    });
    llm.events.push({ name: 'exception', offsetMs: r2(llm.start + llm.duration), attributes: { 'exception.type': timeout ? 'APIConnectionTimeoutError' : 'InternalServerError', 'exception.message': llm.message! } });
    b.root.attributes['error.type'] = timeout ? 'APIConnectionTimeoutError' : 'InternalServerError';
    finish(b, llm.start + llm.duration + 1, stream ? 200 : 500, true);
  }

  // ---- Free-tier rejections: rate limits and users out of free days. ----
  for (let i = 0; i < Math.round(requests.length * 0.03); i++) {
    const b = trace({ at: new Date(now - rand() * days * 86_400_000), uid: pick(uids), placeId: `ChIJ${hex(rand, 11)}`, stream: rand() < 0.72 });
    const code = rand() < 0.6 ? 429 : 402;
    const m = b.add({ name: b.fast ? 'metering' : 'metering.request', step: 'metering', duration: between(18, 55), attributes: { 'wg.rejected': code === 429 ? 'rate_limited' : 'free_limit_reached', 'wg.subscribed': false } });
    b.firestoreInternals(m, true);
    finish(b, m.start + m.duration + 0.5, code);
  }

  return traces.filter((t) => t.at.getTime() <= now);
}

/** Bulk insert (unnest) so the demo reset stays fast. */
export async function insertDemoTraces(db: Pool | PoolClient, traces: GenTrace[]) {
  for (let i = 0; i < traces.length; i += 1000) {
    const batch = traces.slice(i, i + 1000);
    const marks = batch.map((t) =>
      milestonesOf({
        id: t.id, occurredAt: t.at.toISOString(), name: t.route, route: t.route, status: t.status, durationMs: t.duration, cache: t.cache, milestones: t.milestones,
        spans: t.spans.map((s) => ({ spanId: s.spanId, name: s.name, step: s.step, depth: s.depth, startOffsetMs: s.start, durationMs: s.duration, status: s.status, events: s.events })),
      }),
    );
    await db.query(
      `insert into traces (trace_id, occurred_at, name, route, status, status_code, duration_ms, uid, request_id, place_id, cache, tier, model,
         span_count, error_count, service_revision, service_release, first_words_ms, photos_ms, first_audio_ms, complete_ms)
       select * from unnest($1::text[], $2::timestamptz[], $3::text[], $4::text[], $5::text[], $6::int[], $7::float8[], $8::text[], $9::text[],
         $10::text[], $11::text[], $12::text[], $13::text[], $14::int[], $15::int[], $16::text[], $17::text[], $18::float8[], $19::float8[],
         $20::float8[], $21::float8[])
       on conflict do nothing`,
      [
        batch.map((t) => t.id), batch.map((t) => t.at), batch.map((t) => `POST ${t.route}`), batch.map((t) => t.route), batch.map((t) => t.status),
        batch.map((t) => t.code), batch.map((t) => t.duration), batch.map((t) => t.uid), batch.map((t) => t.requestId), batch.map((t) => t.placeId),
        batch.map((t) => t.cache), batch.map((t) => t.tier), batch.map((t) => t.model), batch.map((t) => t.spans.length),
        batch.map((t) => t.spans.filter((s) => s.status === 'error').length),
        batch.map((t) => (t.release ? 'api-00001-demo' : 'world-guide-functions-00042-demo')), batch.map((t) => t.release),
        marks.map((m) => m.firstWords), marks.map((m) => m.photos), marks.map((m) => m.firstAudio), marks.map((m) => m.complete),
      ],
    );
    const spans = batch.flatMap((t) => t.spans.map((s) => ({ t: t.id, s })));
    await db.query(
      `insert into trace_spans (trace_id, span_id, parent_span_id, name, kind, step, depth, start_offset_ms, duration_ms, status, status_message, attributes, events)
       select * from unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::float8[], $9::float8[],
         $10::text[], $11::text[], $12::jsonb[], $13::jsonb[])
       on conflict do nothing`,
      [
        spans.map((x) => x.t), spans.map((x) => x.s.spanId), spans.map((x) => x.s.parentSpanId), spans.map((x) => x.s.name), spans.map((x) => x.s.kind),
        spans.map((x) => x.s.step), spans.map((x) => x.s.depth), spans.map((x) => x.s.start), spans.map((x) => x.s.duration), spans.map((x) => x.s.status),
        spans.map((x) => x.s.message), spans.map((x) => JSON.stringify(x.s.attributes)), spans.map((x) => JSON.stringify(x.s.events)),
      ],
    );
  }
  return traces.length;
}

/** Builds and inserts demo traces for the usage already in `db` (last `days` days). */
export async function seedDemoTraces(db: Pool | PoolClient, { days = 60, now = Date.now(), seed = 20261203 } = {}) {
  const { rows: requests } = await db.query<UsageRequest>(
    `select request_id, min(uid) as uid, min(occurred_at) as at, min(place_id) as place_id, max(tier) as tier,
            coalesce(sum(input_tokens) filter (where operation = 'place_content'), 0)::int as input_tokens,
            coalesce(sum(cached_input_tokens) filter (where operation = 'place_content'), 0)::int as cached_tokens,
            coalesce(sum(output_tokens) filter (where operation = 'place_content'), 0)::int as output_tokens,
            max(model) filter (where operation = 'tts') as tts_model,
            coalesce(sum(characters) filter (where operation = 'tts'), 0)::int as characters,
            coalesce(sum(requests) filter (where operation = 'tts'), 0)::int as tts_requests
       from usage_events
      where occurred_at >= $1 and request_id is not null
      group by request_id
     having count(*) filter (where operation = 'place_content') > 0
      order by min(occurred_at), request_id`,
    [new Date(now - days * 86_400_000)],
  );
  const { rows: users } = await db.query<{ uid: string }>(`select uid from app_users where not auth_deleted order by uid`);
  if (!users.length) return 0;
  const traces = buildDemoTraces(requests, users.map((u) => u.uid), rng(seed), { now, days });
  return insertDemoTraces(db, traces);
}
