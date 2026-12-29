// Fictional OpenTelemetry traces for the demo dataset, shaped like the backend's (world-tour-guide
// docs/tracing.md). Built from the usage rows already in the database, so each generated guide's trace
// has the same request id, user, place, tier and token counts as its cost rows. Adds saved guides,
// free-tier rejections, best-effort steps that failed (Wikipedia timeouts, ElevenLabs 429s), failed
// generations, a two-day "the model was slow" incident, and the small requests behind the map.
//
// The last days run on release 2.1.0, which works side by side where the release before it went one
// step at a time, and a little later the first texts that were written ahead are there. How long each
// step takes is made up, but near what World Guide measured (its docs/perf), so the before and after in
// the demo looks like the real one.
import { randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { milestonesOf, type ApiTrace } from '../src/lib/worldguide';
import { helpers, insertUsageRows, price, rng, type UsageRow } from './usage-gen';

/** Every generated trace's service revision ends like this, so `--clear` removes only demo traces. */
export const DEMO_REVISIONS = '%-demo';
/** And the paid calls that come with the traces have ids that start like this. */
export const DEMO_CALLS = 'demo-trace-';
/** Release 2.1.0 went out this many days ago, and with it the spending limits. */
export const FAST_DAYS = 8;
export const FAST_RELEASE = '2.1.0';
/** And this many days ago the first texts were written ahead. */
export const AHEAD_DAYS = 6;
const DAY = 86_400_000;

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
  attributes: Record<string, string | number | boolean | string[]>;
  events: { name: string; offsetMs: number; attributes: Record<string, string> }[];
}
interface GenTrace {
  id: string;
  at: Date;
  route: string;
  status: 'ok' | 'error';
  code: number;
  duration: number;
  uid: string | null;
  requestId: string | null;
  placeId: string | null;
  cache: 'hit' | 'miss' | null;
  tier: string | null;
  model: string | null;
  spans: GenSpan[];
  /** Null before releases were recorded. */
  release: string | null;
  milestones: ApiTrace['milestones'];
}

interface GuideRequest {
  request_id: string;
  uid: string;
  at: Date;
  place_id: string;
  tier: string | null;
  input_tokens: number;
  cached_tokens: number;
  output_tokens: number;
  characters: number;
  /** Claude wrote the text. Otherwise there was one already. */
  written: boolean;
}
type TripRequest = Pick<GuideRequest, 'request_id' | 'uid' | 'at' | 'input_tokens' | 'cached_tokens' | 'output_tokens'>;

/** Articles about places that don't exist, as the old release asked for them. */
const ARTICLES = ["St.%20Aldwyn's%20Church", 'Harbour%20Light%20(Riverside)', 'Old%20Corn%20Exchange', 'Clock%20Tower%2C%20Millbrook'];

const r2 = (n: number) => Math.round(n * 100) / 100;
const FIRESTORE = { 'db.system.name': 'firestore', 'db.collection.name': 'places' };

/** `payers`: the ones of `uids` who have a plan. Google's free calls are theirs, so they are the ones who look around the most. */
export function buildDemoTraces(requests: GuideRequest[], trips: TripRequest[], uids: string[], payers: string[], rand: () => number, { now = Date.now(), days = 60 } = {}) {
  const { between, int, pick } = helpers(rand);
  const hex = (bytes: number) => Array.from({ length: bytes }, () => int(0, 255).toString(16).padStart(2, '0')).join('');
  const traces: GenTrace[] = [];
  // A two-day window where the model answered slowly and failed more often.
  const incidentStart = now - 11 * DAY;
  const inIncident = (at: number) => at >= incidentStart && at < incidentStart + 2 * DAY;
  const shipped = now - FAST_DAYS * DAY;
  const textsAhead = now - AHEAD_DAYS * DAY;

  /** Starts a trace with its root span and the sign-in check. `t.duration` is filled in by finish(). */
  function begin(o: { at: number; route: string; uid: string | null; placeId?: string; requestId?: string }) {
    const fast = o.at >= shipped;
    // Now and then a server has just started, and its first question to the database takes much longer.
    const cold = rand() < 0.12 ? between(450, 900) : 0;
    const root: GenSpan = {
      spanId: hex(8), parentSpanId: null, name: `POST ${o.route}`, kind: 'server', step: 'request', depth: 0, start: 0, duration: 0, status: 'unset', message: null, events: [],
      attributes: {
        'http.request.method': 'POST', 'http.route': o.route, 'wg.route': o.route.slice(1), 'wg.step': 'request',
        ...(o.uid ? { 'user.id': o.uid } : {}), ...(o.placeId ? { 'wg.place_id': o.placeId } : {}), ...(o.requestId ? { 'wg.request_id': o.requestId } : {}),
      },
    };
    const t: GenTrace = {
      id: hex(16), at: new Date(o.at), route: o.route, status: 'ok', code: 200, duration: 0, uid: o.uid, requestId: o.requestId ?? null, placeId: o.placeId ?? null,
      cache: null, tier: null, model: null, spans: [root], release: fast ? FAST_RELEASE : null, milestones: null,
    };
    type New = Partial<Pick<GenSpan, 'kind' | 'attributes' | 'status' | 'message'>> & { name: string; step?: string; start: number; duration: number };
    const add = (s: New, parent = root): GenSpan => {
      const span: GenSpan = {
        spanId: hex(8), parentSpanId: parent.spanId, name: s.name, kind: s.kind ?? 'internal', step: s.step ?? null, depth: parent.depth + 1,
        start: r2(s.start), duration: r2(s.duration), status: s.status ?? 'unset', message: s.message ?? null, attributes: { ...s.attributes, ...(s.step ? { 'wg.step': s.step } : {}) }, events: [],
      };
      t.spans.push(span);
      return span;
    };
    const http = (step: string, host: string, path: string, start: number, duration: number, parent = root, status = 200, method = 'GET') =>
      add({
        name: `${method} ${host}`, step, kind: 'client', start, duration,
        attributes: { 'http.request.method': method, 'server.address': host, 'url.path': path, 'http.response.status_code': status, ...(status >= 400 ? { 'error.type': String(status) } : {}) },
        ...(status >= 400 ? { status: 'error' as const, message: `HTTP ${status}` } : {}),
      }, parent);
    /** A Firestore step with firebase-admin's own spans inside it. */
    const firestore = (s: New, transaction = false) => {
      const span = add(s);
      const get = Math.min(span.duration * 0.6, span.duration - 2);
      add({ name: 'DocumentReference.Get', start: span.start + 0.4, duration: get }, span);
      if (transaction) add({ name: 'Transaction.Commit', start: span.start + get + 0.8, duration: Math.max(1, span.duration - get - 1.5) }, span);
      return span;
    };
    const auth = add({ name: 'auth.verify', step: 'auth', start: between(0.2, 0.8), duration: cold ? between(25, 70) : between(1.3, 5) });
    if (fast) auth.attributes['wg.app_check'] = rand() < 0.965 ? 'valid' : rand() < 0.85 ? 'missing' : 'invalid';
    return { t, root, add, http, firestore, fast, cold, ready: auth.start + auth.duration + 0.3 };
  }
  type Request = ReturnType<typeof begin>;
  const endOf = (s: GenSpan) => s.start + s.duration;

  function fail(span: GenSpan, type: string, message: string, exception = type) {
    span.status = 'error';
    span.message = message;
    span.attributes['error.type'] = type;
    span.events.push({ name: 'exception', offsetMs: r2(endOf(span)), attributes: { 'exception.type': exception, 'exception.message': message } });
  }

  function finish({ t, root, fast }: Request, end: number, code = 200, error?: string) {
    root.duration = r2(end + (fast ? 0.4 : between(60, 170))); // the old release counted writing the trace itself
    root.attributes['http.response.status_code'] = code;
    if (error) {
      t.status = 'error';
      root.status = 'error';
      root.attributes['error.type'] = error;
    }
    Object.assign(t, { duration: root.duration, code });
    traces.push(t);
  }

  /** Limits and the saved guide: one after the other in the old release, all at once in the new one. Returns when work may start. */
  function open(q: Request, hit: boolean): number {
    const result = hit ? 'hit' : 'miss';
    q.t.cache = result;
    q.root.attributes['wg.cache'] = result;
    const lookup = (start: number, ms: number) => endOf(q.firestore({ name: 'firestore.get places', step: 'cache', kind: 'client', start, duration: ms, attributes: { ...FIRESTORE, 'wg.cache': result } }));
    const limits = (name: string, start: number, ms: number) => endOf(q.firestore({ name, step: 'metering', start, duration: ms, attributes: { 'wg.subscribed': false } }, true));
    if (q.fast) {
      const found = lookup(0.4, between(45, 120) + q.cold);
      const metering = between(110, 200) + q.cold;
      const saved = limits('metering', q.ready, metering);
      if (hit) {
        const sent = r2(Math.max(found, q.ready + metering * 0.55));
        q.root.events.push({ name: 'wg.first_byte', offsetMs: sent, attributes: {} });
        q.t.milestones = { firstWordsMs: sent, photosMs: sent, firstAudioMs: sent, guideMs: sent };
      }
      return saved;
    }
    const checked = limits('metering.request', q.ready, between(95, 210) + q.cold);
    const found = lookup(checked + 0.4, between(35, 62));
    return hit ? found : limits('metering.generation', found + 0.4, between(95, 175));
  }

  /** Looks up the place’s article. `exists`: there is one for sure. */
  function wikipedia(q: Request, start: number, exists = false): GenSpan {
    const slow = !exists && rand() < 0.04;
    const [first, second] = [between(205, 273), rand() < 0.6 ? between(26, 60) : between(300, 600)];
    const limit = q.fast ? 3000 : between(5000, 8000); // the new release gives up sooner
    const wiki = q.add({ name: 'wikipedia.grounding', step: 'wikipedia', start, duration: slow ? limit : first + (q.fast ? 1 : second + 1.5), attributes: { 'wg.wikipedia.found': exists || (!slow && rand() < 0.78) } });
    const call = q.http('wikipedia', 'en.wikipedia.org', '/w/api.php', wiki.start + 0.5, slow ? limit - 1 : first, wiki);
    if (slow) {
      const why = 'The operation was aborted due to timeout';
      delete call.attributes['http.response.status_code'];
      fail(call, 'TimeoutError', why);
      Object.assign(wiki, { status: 'error', message: why });
      wiki.attributes['error.type'] = 'TimeoutError';
    } else if (!q.fast) { // the new release asks once for everything
      q.http('wikipedia', 'en.wikipedia.org', `/api/rest_v1/page/summary/${ARTICLES[parseInt(q.t.id.slice(0, 2), 16) % ARTICLES.length]}`, endOf(call) + 0.5, second, wiki);
    }
    return wiki;
  }

  /** Claude's answer. Returns the span and when its first words came. */
  function chat(q: Request, start: number, stream: boolean, u: Pick<GuideRequest, 'input_tokens' | 'cached_tokens' | 'output_tokens'>, extra: GenSpan['attributes'] = {}) {
    const slow = inIncident(q.t.at.getTime()) ? between(1.6, 2.6) : 1;
    const ttfc = between(480, 1500) * slow;
    const llm = q.add({
      name: 'chat claude-sonnet-5-6', step: 'llm', kind: 'client', start, duration: ttfc + (u.output_tokens / between(140, 205)) * 1000 * slow,
      attributes: {
        'gen_ai.operation.name': 'chat', 'gen_ai.provider.name': 'anthropic', 'gen_ai.request.model': 'claude-sonnet-5-6', 'gen_ai.response.model': 'claude-sonnet-5-6',
        'gen_ai.response.id': `msg_${hex(12)}`, 'gen_ai.response.finish_reasons': ['end_turn'], 'gen_ai.request.stream': stream, 'gen_ai.output.type': 'text', 'server.address': 'api.anthropic.com',
        'gen_ai.usage.input_tokens': u.input_tokens, 'gen_ai.usage.cache_read.input_tokens': u.cached_tokens, 'gen_ai.usage.output_tokens': u.output_tokens,
        ...(stream ? { 'gen_ai.response.time_to_first_chunk': Math.round(ttfc) / 1000 } : {}), ...extra,
      },
    });
    if (stream) llm.events.push({ name: 'gen_ai.first_chunk', offsetMs: r2(llm.start + ttfc), attributes: {} });
    q.t.model = 'claude-sonnet-5-6';
    return { llm, firstWords: llm.start + ttfc };
  }

  const voice = (premium: boolean) =>
    premium ? { provider: 'elevenlabs', model: 'eleven_multilingual_v2', host: 'api.elevenlabs.io', path: '/v1/text-to-speech/r1KmysJdVYZjJCm4mL3b', atOnce: 3 }
      : { provider: 'openai', model: 'tts-1-hd', host: 'api.openai.com', path: '/v1/audio/speech', atOnce: 6 };
  const speech = (characters: number) => 420 + characters * between(2.4, 3.8);
  /** One piece of a narration. The standard voice takes about four seconds, however little it says. */
  const piece = (premium: boolean, characters: number) => (premium ? speech(characters) : between(2900, 4300) + characters * between(1, 2));
  const narration = (q: Request, v: ReturnType<typeof voice>, start: number, characters: number, chunks: number) =>
    q.add({
      name: `text_to_speech ${v.model}`, step: 'tts', start, duration: 0,
      attributes: { 'gen_ai.operation.name': 'text_to_speech', 'gen_ai.provider.name': v.provider, 'gen_ai.request.model': v.model, 'wg.tts.characters': characters, 'wg.tts.chunks': chunks },
    });
  const upload = (q: Request, tts: GenSpan, start: number, characters: number) =>
    q.add({ name: 'storage.upload audio', step: 'storage', kind: 'client', start, duration: between(370, 520), attributes: { 'server.address': 'storage.googleapis.com', 'wg.bytes': Math.round(characters * between(980, 1120)) } }, tts);
  const save = (q: Request, start: number) => q.add({ name: 'firestore.set places', step: 'cache', kind: 'client', start, duration: between(58, 86), attributes: FIRESTORE });

  /** A new guide in the old release: each step waits for the one before it, and only photos and narration share the end. */
  function oldGuide(q: Request, u: GuideRequest, stream: boolean) {
    const places = q.http('places', 'places.googleapis.com', `/v1/places/${u.place_id}`, open(q, false), between(98, 165));
    const wiki = wikipedia(q, endOf(places) + 0.4);
    const { llm } = chat(q, endOf(wiki) + 0.4, stream, u, { 'wg.prompt_version': 'v2' });
    const written = endOf(llm) + 0.5;

    const photos = q.add({ name: 'photos.commons', step: 'photos', start: written, duration: 0, attributes: { 'wg.photos.count': int(0, 4) } });
    let at = written + 0.4;
    for (let i = int(2, 4); i > 0; i--) at = endOf(q.http('photos', 'commons.wikimedia.org', '/w/api.php', at, between(320, 580), photos)) + 0.5;
    photos.duration = r2(at - written);

    const premium = u.tier === 'premium';
    const v = voice(premium);
    const tts = narration(q, v, written, u.characters, 1);
    const busy = premium && rand() < 0.05;
    const call = q.http('tts', v.host, v.path, written + 0.6, busy ? between(90, 240) : speech(u.characters), tts, busy ? 429 : 200, 'POST');
    if (busy) fail(tts, 'no_audio', 'every TTS chunk failed');
    tts.duration = r2((busy ? endOf(call) : endOf(upload(q, tts, endOf(call) + 0.5, u.characters))) + 0.4 - written);
    return endOf(save(q, Math.max(endOf(photos), endOf(tts)) + 0.4));
  }

  /**
   * A new guide in the new release: everything that can start starts, and chapters are spoken while the next ones are
   * written. If a text about the place's article was written ahead, all of it is there at once.
   */
  function newGuide(q: Request, u: GuideRequest, stream: boolean) {
    const wiki = wikipedia(q, 0.6, !u.written); // free, so it doesn't wait for the limits
    const places = q.http('places', 'places.googleapis.com', `/v1/places/${u.place_id}`, open(q, false), between(98, 165));
    const known = Math.max(endOf(places), endOf(wiki)) + 0.4;

    const photos = q.add({ name: 'photos.find', step: 'photos', start: known, duration: 0, attributes: { 'wg.photos.count': int(1, 4) } });
    // From the article, or taken nearby when there is none.
    const list = q.http('photos', 'en.wikipedia.org', '/api/rest_v1/page/media-list/{title}', known + 0.4, between(70, 190), photos);
    const [host, ms] = wiki.attributes['wg.wikipedia.found'] ? ['en.wikipedia.org', between(80, 210)] as const : ['commons.wikimedia.org', between(320, 580)] as const;
    photos.duration = r2(endOf(q.http('photos', host, '/w/api.php', endOf(list) + 0.4, ms, photos)) + 0.4 - known);

    let [firstWords, written] = [known, known];
    if (wiki.attributes['wg.wikipedia.found'] && q.t.at.getTime() >= textsAhead) {
      firstWords = written = endOf(q.firestore({ name: 'firestore.get prepared_guides', step: 'cache', kind: 'client', start: known, duration: between(22, 48), attributes: { ...FIRESTORE, 'db.collection.name': 'prepared_guides' } }));
    }
    if (u.written) {
      const answer = chat(q, written, stream, u, { 'wg.prompt_version': '3.0.0' });
      [firstWords, written] = [answer.firstWords, endOf(answer.llm)];
    }
    // One recording per chapter, the opening sentences first, as many at once as the plan allows.
    const premium = u.tier === 'premium';
    const v = voice(premium);
    const chapters = int(4, 6);
    const pieces = [140, ...Array.from({ length: chapters }, () => Math.round((u.characters - 140) / chapters))];
    const start = firstWords + (written - firstWords) * (140 / u.characters);
    const tts = narration(q, v, start, u.characters, pieces.length);
    const slots = Array<number>(v.atOnce).fill(0);
    const busy = premium && rand() < 0.02;
    let spoken = 0;
    let heard: number | null = null;
    pieces.forEach((characters, i) => {
      spoken += characters;
      const slot = slots.indexOf(Math.min(...slots));
      const from = Math.max(slots[slot]!, firstWords + (written - firstWords) * Math.min(1, spoken / u.characters)) + 0.5;
      const call = q.http('tts', v.host, v.path, from, busy ? between(90, 240) : piece(premium, characters), tts, busy ? 429 : 200, 'POST');
      call.attributes['wg.tts.characters'] = characters;
      slots[slot] = endOf(call);
      if (i === 0 && !busy) heard = endOf(upload(q, tts, endOf(call) + 0.5, characters));
    });
    const last = Math.max(...slots);
    if (premium && !busy) tts.attributes['wg.tts.credits'] = Math.round(u.characters / 2); // a plan that pays half a credit per character
    if (busy) fail(tts, 'no_audio', 'the opening could not be spoken');
    tts.duration = r2((busy ? last : Math.max(heard ?? 0, endOf(upload(q, tts, last + 1, u.characters)))) + 0.4 - start);

    const text = Math.max(written, endOf(photos)) + 0.4;
    const saved = endOf(save(q, text));
    q.t.milestones = { firstWordsMs: stream ? r2(firstWords + between(2, 30)) : null, photosMs: r2(endOf(photos)), firstAudioMs: heard === null ? null : r2(heard), guideMs: r2(text) };
    return busy ? Math.max(saved, endOf(tts)) : endOf(save(q, Math.max(saved, endOf(tts)) + 0.4));
  }

  const routeFor = (stream: boolean) => (stream ? '/streamPlaceContent' : '/getPlaceContent');

  // ---- New guides, one per usage request id, and the times they are opened again later ----
  for (const u of requests) {
    const stream = rand() < 0.88;
    const at = u.at.getTime() - 800; // the first paid call comes a moment after the request
    const q = begin({ at, route: routeFor(stream), uid: u.uid, placeId: u.place_id, requestId: u.request_id });
    q.t.tier = u.tier ?? 'standard';
    q.root.attributes['wg.tier'] = q.t.tier;
    finish(q, q.fast ? newGuide(q, u, stream) : oldGuide(q, u, stream));

    for (let i = Math.floor(Math.pow(rand(), 1.6) * 4); i > 0; i--) {
      const when = at + int(1, 20 * 24) * 3600_000;
      if (when >= now) continue;
      const h = begin({ at: when, route: routeFor(rand() < 0.88), uid: pick(uids), placeId: u.place_id });
      finish(h, open(h, true) + 0.5);
    }
  }

  // ---- Trip planner replies ----
  for (const u of trips) {
    const q = begin({ at: u.at.getTime() - 500, route: '/itineraryChat', uid: u.uid, requestId: u.request_id });
    const allowed = endOf(q.firestore({ name: q.fast ? 'metering' : 'metering.request', step: 'metering', start: q.ready, duration: between(110, 200) + q.cold, attributes: { 'wg.subscribed': true } }, true));
    const { llm, firstWords } = chat(q, allowed + 0.4, true, u);
    if (q.fast) q.t.milestones = { firstWordsMs: r2(firstWords), photosMs: null, firstAudioMs: null, guideMs: r2(endOf(llm)) };
    finish(q, endOf(llm) + 0.5);
  }

  // ---- Failed generations: model errors, more of them during the incident. Nothing was billed. ----
  const failures = Math.round(requests.length * 0.012);
  for (let i = 0; i < failures + 14; i++) {
    const at = i < failures ? now - rand() * days * DAY : incidentStart + rand() * 2 * DAY;
    const stream = rand() < 0.88;
    const placeId = `ChIJ${hex(11)}`;
    const q = begin({ at, route: routeFor(stream), uid: pick(uids), placeId });
    const wikiFirst = q.fast ? wikipedia(q, 0.6) : null;
    const places = q.http('places', 'places.googleapis.com', `/v1/places/${placeId}`, open(q, false), between(98, 165));
    const known = Math.max(endOf(places), endOf(wikiFirst ?? wikipedia(q, endOf(places) + 0.4))) + 0.4;
    const timeout = rand() < 0.5;
    const type = timeout ? 'APIConnectionTimeoutError' : 'InternalServerError';
    const { llm } = chat(q, known, false, { input_tokens: 0, cached_tokens: 0, output_tokens: 0 });
    llm.duration = r2(timeout ? between(60_000, 75_000) : between(900, 4000));
    for (const k of Object.keys(llm.attributes)) if (/usage|response/.test(k)) delete llm.attributes[k];
    llm.attributes['gen_ai.request.stream'] = stream;
    fail(llm, timeout ? type : '500', timeout ? 'Request timed out.' : 'The server had an error while processing your request.', type);
    finish(q, endOf(llm) + 1, stream ? 200 : 500, type);
  }

  // ---- Turned away: rate limits, and people out of free days. ----
  for (let i = 0; i < Math.round(requests.length * 0.03); i++) {
    const q = begin({ at: now - rand() * days * DAY, route: routeFor(rand() < 0.88), uid: pick(uids), placeId: `ChIJ${hex(11)}` });
    const code = rand() < 0.6 ? 429 : 402;
    const m = q.firestore({
      name: q.fast ? 'metering' : 'metering.request', step: 'metering', start: q.ready, duration: between(60, 140) + q.cold,
      attributes: { 'wg.rejected': code === 429 ? 'rate_limited' : 'free_limit_reached', 'wg.subscribed': false },
    }, true);
    finish(q, endOf(m) + 0.5, code);
  }

  // ---- The small requests behind the map, new with 2.1.0. They say where someone is, so they don't say who it was. ----
  const usage: UsageRow[] = [];
  const google = (model: string, operation: string, cost: number) => ({ model, operation, cost });
  const SMALL: { route: string; perDay: number; asks?: { model: string; operation: string; cost: number }; host?: string; path?: string; ms?: [number, number]; reads?: string }[] = [
    { route: '/knownPlaces', perDay: 58, reads: 'firestore.get known_places' },
    { route: '/mapPins', perDay: 20, asks: google('places-nearby-pro', 'map_pins', price.nearby(1)), path: '/v1/places:searchNearby', ms: [130, 320] },
    { route: '/popularPlaces', perDay: 8, asks: google('places-nearby-enterprise', 'popular_places', price.nearbyRated(1)), path: '/v1/places:searchNearby', ms: [160, 380] },
    { route: '/searchPlaces', perDay: 15, asks: google('places-text-search-pro', 'place_search', price.textSearch(1)), path: '/v1/places:searchText', ms: [180, 460] },
    { route: '/transitRoute', perDay: 9, asks: google('routes-essentials', 'transit_route', price.route(1)), host: 'routes.googleapis.com', path: '/directions/v2:computeRoutes', ms: [140, 420] },
    { route: '/walkNearby', perDay: 14, asks: google('places-nearby-enterprise', 'walk_nearby', price.nearbyRated(1)), path: '/v1/places:searchNearby', ms: [160, 380], reads: 'firestore.getAll places' },
    { route: '/nearbyGuides', perDay: 64, reads: 'firestore.getAll places' },
    { route: '/nearbyNow', perDay: 44, reads: 'firestore.getAll now_cells' },
    { route: '/walkHighlights', perDay: 16, reads: 'firestore.getAll places' },
    { route: '/placeEvents', perDay: 9, reads: 'firestore.getAll now_cells' },
    { route: '/walkReport', perDay: 11 },
  ];
  for (const kind of SMALL) {
    for (let i = Math.round(kind.perDay * FAST_DAYS); i > 0; i--) {
      const at = now - rand() * FAST_DAYS * DAY;
      const q = begin({ at, route: kind.route, uid: null });
      const counted = q.firestore({ name: 'metering', step: 'metering', start: q.ready, duration: between(70, 150) + q.cold }, true);
      let end = endOf(counted);
      if (kind.asks) {
        const failed = rand() < 0.006;
        const call = q.http('places', kind.host ?? 'places.googleapis.com', kind.path!, q.ready + 0.3, between(...kind.ms!), q.root, failed ? 503 : 200, 'POST');
        end = Math.max(end, endOf(call));
        if (failed) {
          finish(q, end + 0.5, 502, '503');
          continue;
        }
        // A paid call has a time, so with a name on it Walk mode's would say when someone was out walking.
        const uid = kind.route === '/walkNearby' ? 'system' : pick(payers.length ? payers : uids);
        usage.push({ id: `${DEMO_CALLS}${randomUUID()}`, uid, at: new Date(at), provider: 'google', model: kind.asks.model, operation: kind.asks.operation, requests: 1, cost: kind.asks.cost });
      }
      if (kind.reads) {
        const collection = kind.reads.split(' ')[1]!;
        const read = q.firestore({ name: kind.reads, step: 'cache', kind: 'client', start: kind.asks ? end + 0.3 : q.ready, duration: between(38, 90) + q.cold, attributes: { 'db.system.name': 'firestore', 'db.collection.name': collection } });
        end = Math.max(end, endOf(read));
      }
      finish(q, end + 0.5);
    }
  }

  // ---- First requests of new accounts that had no document yet. The old release kept the database's words about it,
  // with the account's id in them, so that is for the console to mask. ----
  for (let i = 0; i < 6; i++) {
    const uid = pick(uids);
    const q = begin({ at: shipped - rand() * 20 * DAY, route: routeFor(true), uid, placeId: `ChIJ${hex(11)}` });
    const limits = q.firestore({ name: 'metering.request', step: 'metering', start: q.ready, duration: between(110, 200) + q.cold }, true);
    fail(limits, '5', `5 NOT_FOUND: No document to update: projects/world-guide-demo/databases/(default)/documents/users/${uid}`, 'Error');
    finish(q, endOf(limits) + 0.5, 500, '5');
  }

  return { traces: traces.filter((t) => t.at.getTime() <= now), usage };
}

/** Bulk insert (unnest) so the demo reset stays fast. */
async function insertDemoTraces(db: Pool | PoolClient, traces: GenTrace[]) {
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

/** Builds and inserts demo traces for the usage already in `db` (last `days` days), and the usage of the small requests. */
export async function seedDemoTraces(db: Pool | PoolClient, { days = 60, now = Date.now(), seed = 20261203 } = {}) {
  const { rows } = await db.query<GuideRequest & { trip: boolean }>(
    `select request_id, min(uid) as uid, min(occurred_at) as at, min(place_id) as place_id, max(tier) as tier,
            bool_or(operation = 'itinerary_chat') as trip, bool_or(operation = 'place_content') as written,
            coalesce(sum(input_tokens), 0)::int as input_tokens, coalesce(sum(cached_input_tokens), 0)::int as cached_tokens,
            coalesce(sum(output_tokens), 0)::int as output_tokens, coalesce(sum(characters), 0)::int as characters
       from usage_events
      where occurred_at >= $1 and request_id is not null
      group by request_id
     having bool_or(operation in ('place_content', 'tts', 'itinerary_chat'))
      order by min(occurred_at), request_id`,
    [new Date(now - days * DAY)],
  );
  const { rows: users } = await db.query<{ uid: string; pays: boolean }>(`select uid, plan <> 'free' as pays from app_users where not auth_deleted order by uid`);
  if (!users.length) return 0;
  const { traces, usage } = buildDemoTraces(
    rows.filter((r) => !r.trip), rows.filter((r) => r.trip), users.map((u) => u.uid), users.filter((u) => u.pays).map((u) => u.uid), rng(seed), { now, days },
  );
  await insertUsageRows(db, usage);
  return insertDemoTraces(db, traces);
}
