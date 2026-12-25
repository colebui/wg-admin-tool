// Fictional data for the Discover screen and the speed comparison: trending places with 30 days of
// history, local events, walking alerts, background jobs, the phone's own timings and the console's.
// The cities are real, every venue, event, article and number is made up. Links go to `.example`
// addresses. Scores follow World Guide's own rules (functions/src/trending/score.ts there), so a
// place's number always fits the evidence shown under it. No text names a month or a date, because the
// public demo is seeded again every night, all year.
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { dayIn, HEAT } from '../src/lib/discover';
import { PAGES } from '../src/lib/pages';
import { insertPageTimings, type PageTiming } from '../src/lib/speed';
import {
  insertJobRuns, insertTimings, upsertAlertDays, upsertHotPlaces, upsertLocalEvents,
  type ApiAlertDay, type ApiHotPlace, type ApiJobRun, type ApiLocalEvent, type ApiTiming, type Recurrence,
} from '../src/lib/worldguide';
import { FAST_DAYS, FAST_RELEASE } from './trace-gen';
import { helpers, insertUsageRows, price, rng, type UsageRow } from './usage-gen';

const DAY = 86_400_000;
/** Walk mode went out this many days ago. Its trending and event alerts came with the hot meter. */
const WALK_DAYS = 26;

const CITIES = {
  'New York': 'America/New_York',
  'San Francisco': 'America/Los_Angeles',
  'Mexico City': 'America/Mexico_City',
  London: 'Europe/London',
  Lisbon: 'Europe/Lisbon',
  Tokyo: 'Asia/Tokyo',
} as const;
type City = keyof typeof CITIES;

interface Place {
  name: string;
  city: City;
  category: string;
  /** Change in Wikipedia readers, in percent: this week against the four before, this month against the last. */
  readers?: [week: number, month: number];
  /** Why readers rose, once a search found out. */
  why?: string;
  /** Ages in days of the articles that mention it, one per publisher, and what they say. */
  articles?: { ages: number[]; about: string };
  /** Bad news: kept off the meter. */
  blocked?: true;
}

const PLACES: Place[] = [
  { name: 'The Quiet Volcano', city: 'Mexico City', category: 'sightseeing', readers: [170, 96], why: 'Night walks along the crater, new this month', articles: { ages: [4, 9, 15], about: 'Night walks along the crater, new this month' } },
  { name: 'Night Heron Karaoke Lounge', city: 'New York', category: 'nightlife', articles: { ages: [3, 8, 14, 21], about: 'Four city guides call it the best new karaoke room' } },
  { name: 'Ninth Lantern Ramen', city: 'Tokyo', category: 'food', articles: { ages: [11, 13, 19, 24], about: 'New ramen counter with only nine seats' } },
  { name: 'Little Meridian Observatory', city: 'Lisbon', category: 'museums', readers: [62, 38], why: 'Reopened after a two-year restoration', articles: { ages: [12, 16, 27], about: 'Reopened after a two-year restoration' } },
  { name: 'Moonlit Quarry Baths', city: 'Tokyo', category: 'activities', articles: { ages: [6, 10, 18], about: 'New open-air baths in an old quarry' } },
  { name: 'Glasshouse Nine Rooftop', city: 'London', category: 'drinks', articles: { ages: [5, 7, 12], about: 'New rooftop bar under a glass roof' } },
  { name: 'Paper Comet Books', city: 'Lisbon', category: 'shopping', articles: { ages: [14, 22, 26], about: 'New bookshop with readings every night' } },
  { name: 'Saffron Switchboard', city: 'New York', category: 'food', articles: { ages: [2, 17], about: 'Its chef just won a city award' } },
  { name: 'Moth & Marble Supper Club', city: 'San Francisco', category: 'nightlife', articles: { ages: [6, 25], about: 'New supper club with a house jazz trio' } },
  { name: 'Mosaic Steps Garden', city: 'Mexico City', category: 'outdoors', readers: [84, 41], why: 'The steps are lit up again after dark' },
  { name: 'Harbor Fig Bakery', city: 'San Francisco', category: 'coffee', articles: { ages: [16, 20], about: 'New bakery with a line around the block' } },
  { name: 'Copperline Night Market', city: 'Mexico City', category: 'shopping', articles: { ages: [9, 28], about: 'Night market is now on every weekend' } },
  { name: 'Low Tide Listening Room', city: 'Lisbon', category: 'nightlife', articles: { ages: [20, 23], about: 'New listening bar by the river' } },
  { name: 'Bluebell Pinball Arcade', city: 'Tokyo', category: 'activities', readers: [51, 22], why: 'Hosts the next pinball world final' },
  { name: 'The Velvet Compass', city: 'London', category: 'nightlife', articles: { ages: [33, 36], about: 'Comedy nights moved in upstairs' } },
  { name: 'Union Kiln Pottery Bar', city: 'San Francisco', category: 'activities', articles: { ages: [5], about: 'New pottery bar with its own kiln' } },
  { name: 'Otter & Anvil Taproom', city: 'New York', category: 'drinks', articles: { ages: [7], about: 'New beer hall with a weekly quiz' } },
  { name: 'Foxglove Open Air Cinema', city: 'Lisbon', category: 'activities', readers: [29, 31] },
  { name: 'Tin Sparrow Coffee Works', city: 'Tokyo', category: 'coffee', articles: { ages: [18], about: 'New roastery in an old garage' } },
  { name: 'Salt Lantern Oyster Bar', city: 'San Francisco', category: 'food', articles: { ages: [22], about: 'New oyster bar on the pier' } },
  { name: 'Static Orchard Records', city: 'London', category: 'shopping', articles: { ages: [29], about: 'Record shop now hosts live sessions' } },
  { name: 'Halfmoon Tide Pools', city: 'San Francisco', category: 'outdoors', readers: [26, 18] },
  // Three the app doesn't show: it cooled down, nobody knows yet why its readers rose, and bad news.
  { name: 'Brass Pelican Social', city: 'New York', category: 'nightlife', articles: { ages: [38], about: 'New social club with dancing on Wednesdays' } },
  { name: 'Old Signal Tower', city: 'London', category: 'sightseeing', readers: [320, 140] },
  { name: 'Cinder Bridge', city: 'New York', category: 'sightseeing', readers: [210, 95], blocked: true },
];

/** How sure the backend is: the place's own page, another site's, or a page that doesn't say how old it is. */
const SURE = { own: 0.9, listing: 0.75, undated: 0.65 } as const;

/** A weekday (0 = Sunday), one day, or every day from one to another except when it's closed. Days count from today. */
type When = { weekday: number } | { inDays: number } | { from: number; until: number; open?: number[] };

/** place, title, category, when, start, end, where it was found. */
type Night = [string, string, string, When, string | null, string | null, keyof typeof SURE];
const EVENTS: Night[] = [
  ['Night Heron Karaoke Lounge', 'Thursday karaoke', 'karaoke', { weekday: 4 }, '20:00', '01:00', 'own'],
  ['Night Heron Karaoke Lounge', 'Sunday duets night', 'karaoke', { weekday: 0 }, '19:00', '23:00', 'listing'],
  ['Otter & Anvil Taproom', 'Pub quiz', 'trivia', { weekday: 2 }, '19:30', '21:30', 'own'],
  ['Otter & Anvil Taproom', 'Bluegrass brunch', 'live_music', { weekday: 6 }, '11:00', '14:00', 'own'],
  ['Brass Pelican Social', 'Salsa class, then dancing', 'dancing', { weekday: 3 }, '20:30', '00:30', 'own'],
  ['Brass Pelican Social', 'Vinyl Friday', 'dj', { weekday: 5 }, '21:00', '02:00', 'undated'],
  ['Saffron Switchboard', 'Supper and stories', 'food', { weekday: 1 }, '18:30', '21:00', 'undated'],
  ['Moth & Marble Supper Club', 'House jazz trio', 'live_music', { weekday: 5 }, '19:30', '22:30', 'own'],
  ['Moth & Marble Supper Club', 'Open mic', 'open_mic', { weekday: 2 }, '19:00', '22:00', 'own'],
  ['Salt Lantern Oyster Bar', 'Oyster happy hour', 'happy_hour', { weekday: 1 }, '16:00', '18:00', 'own'],
  ['Union Kiln Pottery Bar', 'Throw and sip', 'art', { weekday: 4 }, '18:00', '20:00', 'own'],
  ['Union Kiln Pottery Bar', 'Glaze night', 'art', { weekday: 6 }, '17:00', '20:00', 'undated'],
  ['Harbor Fig Bakery', 'Sourdough workshop', 'food', { inDays: 9 }, '10:00', '13:00', 'own'],
  ['Copperline Night Market', 'Night market', 'market', { weekday: 5 }, '18:00', '23:30', 'own'],
  ['Copperline Night Market', 'Night market', 'market', { weekday: 6 }, '18:00', '23:30', 'own'],
  ['The Quiet Volcano', 'Lantern walk to the crater', 'tour', { weekday: 3 }, '19:00', '21:30', 'listing'],
  ['Mosaic Steps Garden', 'Sunrise yoga', 'sports', { weekday: 0 }, '07:00', '08:00', 'undated'],
  ['Glasshouse Nine Rooftop', 'Rooftop DJ set', 'dj', { weekday: 6 }, '20:00', '01:00', 'own'],
  ['The Velvet Compass', 'Stand-up Monday', 'comedy', { weekday: 1 }, '19:45', '22:00', 'own'],
  ['The Velvet Compass', 'Quiz and curry', 'trivia', { weekday: 3 }, '19:00', '21:30', 'listing'],
  ['Static Orchard Records', 'In-store session', 'live_music', { weekday: 4 }, '18:30', '20:00', 'listing'],
  ['Static Orchard Records', 'Record fair', 'market', { inDays: 16 }, '10:00', '17:00', 'own'],
  ['Low Tide Listening Room', 'Fado by candlelight', 'live_music', { weekday: 4 }, '21:30', '23:30', 'own'],
  ['Low Tide Listening Room', 'Ambient Sunday', 'dj', { weekday: 0 }, '17:00', '20:00', 'listing'],
  ['Foxglove Open Air Cinema', 'Classic film night', 'theater', { weekday: 5 }, '20:30', '23:00', 'own'],
  ['Paper Comet Books', 'Poetry in two languages', 'open_mic', { weekday: 2 }, '18:30', '20:00', 'own'],
  // Every night, which the backend sends as seven events.
  ...[0, 1, 2, 3, 4, 5, 6].map((weekday): Night => ['Paper Comet Books', 'Bedtime stories for grown-ups', 'theater', { weekday }, '21:00', '22:00', 'own']),
  ['Little Meridian Observatory', 'Public star viewing', 'tour', { inDays: 5 }, '21:00', '23:30', 'own'],
  ['Bluebell Pinball Arcade', 'Pinball league', 'sports', { weekday: 3 }, '19:00', '22:00', 'own'],
  ['Bluebell Pinball Arcade', 'High score Saturday', 'other', { weekday: 6 }, '15:00', '21:00', 'listing'],
  ['Tin Sparrow Coffee Works', 'Latte art throwdown', 'food', { inDays: 13 }, '18:00', '20:30', 'own'],
  ['Moonlit Quarry Baths', 'Silent soak', 'other', { weekday: 1 }, '20:00', null, 'own'],
  ['Ninth Lantern Ramen', 'Late-night bowl hour', 'happy_hour', { weekday: 5 }, '22:00', '23:30', 'listing'],
  ['Little Meridian Observatory', 'Maps of the night sky', 'art', { from: -24, until: 33, open: [0, 2, 3, 4, 5, 6] }, null, null, 'own'],
  ['Copperline Night Market', 'Street food festival', 'festival', { from: -4, until: 9 }, '12:00', '22:00', 'listing'],
  ['Union Kiln Pottery Bar', 'Ten potters, one kiln', 'art', { from: 8, until: 29, open: [0, 5, 6] }, '11:00', '18:00', 'own'],
];

const slug = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');
/** Ids look like the backend's: the same thing always gets the same one. */
const stableId = (...parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex').slice(0, 24);
const placeIdOf = (name: string) => `ChIJ${createHash('sha256').update(`demo ${name}`).digest('base64url').slice(0, 23)}`;
const cityOf = (name: string) => PLACES.find((p) => p.name === name)!.city;
/** Made-up guides and newspapers. Which one wrote first goes by the place, so links stay the same. */
const PRESS = ['thelongweekend.example', 'citytable.example', 'afterdark.example', 'thecornerpost.example'];

// ---------- World Guide's scoring rules ----------

const CURVE = [[1, 0], [1.25, 40], [1.6, 60], [2.5, 80], [6, 100]] as const;
/** Points for growing by this factor. Between two points of the curve it moves evenly on a log scale. */
function scoreForRatio(ratio: number): number {
  for (let i = 1; i < CURVE.length; i++) {
    const [[r0, s0], [r1, s1]] = [CURVE[i - 1]!, CURVE[i]!];
    if (ratio <= r1) return Math.max(0, Math.round(s0 + ((s1 - s0) * Math.log(ratio / r0)) / Math.log(r1 / r0)));
  }
  return 100;
}
const riseOf = ([week, month]: [number, number]) => Math.max(scoreForRatio(1 + week / 100), scoreForRatio((1 + month / 100) ** 1.2));
/** Points for this many publishers, the newest article being this old. */
const pressOf = (publishers: number, newest: number) => (publishers ? [45, 62, 74, 84][Math.min(publishers, 4) - 1]! + (newest <= 7 ? 5 : newest > 30 ? -10 : 0) : 0);
/** The stronger source decides, and a second one that agrees adds a little. */
const combined = (a: number, b: number) => Math.min(100, Math.max(a, b) + (a >= 40 && b >= 40 ? 10 : 0));

function hotPlaces(now: number, rand: () => number): { today: ApiHotPlace[]; history: { id: string; day: string; score: number }[] } {
  const { between, int } = helpers(rand);
  const history: { id: string; day: string; score: number }[] = [];
  const today = PLACES.map((p): ApiHotPlace => {
    const id = stableId(placeIdOf(p.name));
    const ages = p.articles?.ages ?? [];
    const full = p.readers ? riseOf(p.readers) : 0;
    // A rise this steep is news, and news waits until someone has found out what it is.
    const shown = p.readers && !p.blocked && (p.why || Math.max(...p.readers) <= 150) ? full : 0;
    const firstSeen = Math.max(...ages, p.readers ? int(12, 26) : 0);
    /** The score `ago` days back: only the articles that were out by then, and readers on their way up. */
    const at = (ago: number) => {
      const out = ages.filter((a) => a >= ago);
      const rise = Math.round(shown * (1 - 0.7 * (ago / (firstSeen + 1)) ** 0.8) + (ago ? between(-2.5, 2.5) : 0));
      return combined(rise >= 40 ? rise : 0, pressOf(out.length, Math.min(...out) - ago));
    };
    for (let ago = Math.min(firstSeen, 29); ago >= 1; ago--) history.push({ id, day: new Date(now - ago * DAY).toISOString().slice(0, 10), score: at(ago) });
    const score = at(0);
    const [week, month] = p.readers ?? [0, 0];
    const [grew, during] = week >= month ? [week, 'week'] : [month, 'month'];
    const readersText = `Readers up ${grew}% this ${during}`;
    const press = PRESS[slug(p.name).length % PRESS.length]!;
    const evidence = [
      ...(ages.length ? [{ points: pressOf(ages.length, ages[0]!), reason: p.articles!.about, sourceName: press, sourceUrl: `https://${press}/${slug(p.city)}/${slug(p.name)}`, signal: { source: 'articles', label: 'In the press', value: `${ages.length} publisher${ages.length === 1 ? '' : 's'} in 45 days` } }] : []),
      ...(shown >= 40 ? [{ points: shown, reason: p.why ?? `Looked up ${grew}% more than usual this ${during}`, sourceName: 'Wikipedia', sourceUrl: `https://encyclopedia.example/${slug(p.name)}`, signal: { source: 'wikipedia', label: 'Wikipedia', value: readersText } }] : []),
    ].sort((a, b) => b.points - a.points);
    return {
      id, placeId: placeIdOf(p.name), name: p.name, city: p.city, category: p.category, score,
      level: HEAT.find((h) => score >= h.from)?.level ?? 'none',
      trend: { weekPct: p.readers?.[0] ?? null, monthPct: p.readers?.[1] ?? null },
      reasons: [...new Set(evidence.map((e) => e.reason))], signals: evidence.map((e) => e.signal),
      sourceName: evidence[0]?.sourceName ?? '', sourceUrl: evidence[0]?.sourceUrl ?? null,
      computedAt: new Date(now - 3 * 3600_000).toISOString(), firstSeenAt: new Date(now - firstSeen * DAY).toISOString(),
      expiresAt: new Date(now + 28 * DAY).toISOString(), // longer than the real ones, so a demo doesn't thin out
    };
  });
  return { today, history };
}

function events(now: number, rand: () => number): ApiLocalEvent[] {
  const { int } = helpers(rand);
  return EVENTS.map(([placeName, title, category, on, startTime, endTime, found]) => {
    const city = cityOf(placeName);
    const timeZone = CITIES[city];
    const date = (inDays: number) => dayIn(timeZone, new Date(now + inDays * DAY));
    const at = { startTime, endTime };
    const recurrence: Recurrence = 'weekday' in on ? { kind: 'weekly', weekday: on.weekday, ...at }
      : 'inDays' in on ? { kind: 'once', date: date(on.inDays), ...at }
      : { kind: 'once', date: date(on.from), lastDate: date(on.until), ...(on.open && { weekdays: on.open }), ...at };
    // What tells it from the place's other events. A run stays the same event when it's extended.
    const day = recurrence.kind === 'weekly' ? String(recurrence.weekday) : recurrence.lastDate ? `run|${slug(title)}` : recurrence.date;
    const host = found === 'listing' ? `whatson-${slug(city)}.example` : `${slug(placeName)}.example`;
    return {
      id: stableId(placeIdOf(placeName), category, day), placeId: placeIdOf(placeName), placeName, city, title, category, recurrence, timeZone,
      source: 'web', sourceName: host, sourceUrl: `https://${host}/${found === 'listing' ? slug(placeName) : 'events'}`, confidence: SURE[found],
      lastVerifiedAt: new Date(now - int(1, 6) * DAY - int(0, 20) * 3600_000).toISOString(),
      expiresAt: new Date(Math.min(now + 28 * DAY, recurrence.kind === 'once' ? Date.parse(recurrence.lastDate ?? recurrence.date) + 2 * DAY : Infinity)).toISOString(),
      hidden: title === 'Glaze night', // one an editor already took out of the app
    };
  });
}

/**
 * What the background look-ups did in the last 30 days, for six cities: sights every day, articles
 * every third day, events every week, and a venue now and then when someone opens its page. Claude's
 * tokens, its web searches and Google's name matching are in the usage rows, under the uid "system".
 */
function jobs(now: number, rand: () => number) {
  const { between, int, pick } = helpers(rand);
  const runs: ApiJobRun[] = [];
  const usage: UsageRow[] = [];

  /** One question to Claude that needs the web. Returns what it cost. */
  function search(at: number, operation: string, requestId: string, searches: number, pages: number): number {
    const inputTokens = 9_000 + searches * int(5_000, 9_000) + pages * int(2_500, 5_000);
    const cachedInputTokens = Math.round(inputTokens * between(0.45, 0.65));
    const outputTokens = int(1_800, 4_200);
    const row = { uid: 'system', at: new Date(at), provider: 'anthropic', operation, requestId };
    const [tokens, looks] = [price.sonnet(inputTokens, cachedInputTokens, outputTokens), price.webSearch(searches)];
    usage.push({ ...row, model: 'claude-sonnet-5-6', inputTokens, cachedInputTokens, outputTokens, cost: tokens }, { ...row, model: 'web-search', requests: searches, cost: looks });
    return Math.round((tokens + looks) * 1e6) / 1e6;
  }
  function match(at: number, requestId: string, names: number) {
    for (let i = 0; i < names; i++) usage.push({ uid: 'system', at: new Date(at + i * 90), provider: 'google', model: 'places-text-search-pro', operation: 'place_match', requests: 1, cost: price.textSearch(1), requestId });
  }

  Object.keys(CITIES).forEach((city, c) => {
    const places = PLACES.filter((p) => p.city === city).length;
    const nights = EVENTS.filter(([p]) => cityOf(p) === city).length;
    for (let d = 29; d >= 0; d--) {
      const start = new Date(now - d * DAY).setUTCHours([15, 17, 16, 9, 10, 1][c]!, int(0, 59), int(0, 59), 0);
      if (start > now) continue;
      const requestId = randomUUID();
      const run = (job: string, after: number, durationMs: number, r: Partial<ApiJobRun>) =>
        runs.push({ id: randomUUID(), job, occurredAt: new Date(start + after).toISOString(), durationMs: Math.round(durationMs), ok: !r.error, itemsRead: 0, itemsWritten: 0, costUsd: 0, error: null, ...r });

      run('area', 0, between(900, 2600), { itemsRead: int(180, 420) });
      if (city === 'Tokyo' && d === 17) {
        run('sights', 3_000, 30_200, { error: 'Wikipedia didn’t answer in time' });
        continue;
      }
      // Counting readers is free. Claude is only asked when a rise needs explaining.
      const explain = rand() < 0.4;
      if (explain) match(start + 6_000, requestId, int(1, 3));
      run('sights', 3_000, explain ? between(34_000, 71_000) : between(4_200, 9_800), {
        itemsRead: int(186, 200), itemsWritten: int(1, places), costUsd: explain ? search(start + 9_000, 'trend_discovery', requestId, int(2, 4), int(1, 3)) : 0,
      });
      if ((d + c) % 3 === 0) {
        if (city === 'London' && d >= 9 && d < 12) run('articles', 80_000, 240, { error: "today's budget for searches is used up" });
        else {
          const found = int(3, 7);
          match(start + 170_000, requestId, found);
          run('articles', 80_000, between(62_000, 118_000), { itemsRead: found, itemsWritten: places, costUsd: search(start + 90_000, 'trend_discovery', requestId, int(9, 14), int(5, 9)) });
        }
      }
      if ((d + c) % 7 === 0) {
        const found = nights + int(0, 4);
        match(start + 150_000, requestId, Math.min(15, Math.ceil(found * 0.7)));
        run('events', 3_100, between(84_000, 158_000), { itemsRead: found, itemsWritten: Math.min(found, nights), costUsd: search(start + 8_000, 'event_discovery', requestId, int(11, 16), int(7, 12)) });
      }
    }
  });
  // Someone opened a bar's page before its area had been looked at.
  for (let i = 0; i < 32; i++) {
    const at = now - int(1, 28 * 24) * 3600_000 - int(0, 3599) * 1000;
    const found = pick([0, 0, 1, 2, 3]);
    runs.push({ id: randomUUID(), job: 'venue_events', occurredAt: new Date(at).toISOString(), durationMs: Math.round(between(11_000, 38_000)), ok: true, itemsRead: found, itemsWritten: found, costUsd: search(at + 400, 'event_discovery', randomUUID(), int(1, 3), int(1, 3)), error: null });
  }
  return { runs, usage };
}

function alertStats(now: number, rand: () => number): ApiAlertDay[] {
  const { between, int } = helpers(rand);
  const share = (n: number, parts: Record<string, number>) => Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, Math.min(n, Math.round(n * p * between(0.8, 1.2)))]));
  return Array.from({ length: WALK_DAYS }, (_, i) => {
    const d = WALK_DAYS - 1 - i;
    const date = new Date(now - d * DAY);
    const weekend = [0, 6].includes(date.getUTCDay()) ? 1.6 : 1;
    const usersOn = Math.max(1, Math.round((3 + (11 * i) / WALK_DAYS) * weekend * between(0.8, 1.2)));
    const sessions = usersOn + int(0, Math.ceil(usersOn / 3));
    const trending = d < FAST_DAYS;
    const sent = { favorite: Math.round(sessions * between(0.5, 0.9)), popular: Math.round(sessions * between(1, 1.6)), hot: trending ? Math.round(sessions * between(0.4, 0.9)) : 0, event: trending ? Math.round(sessions * between(0.2, 0.5)) : 0 };
    const rate = { favorite: 0.46, popular: 0.21, hot: 0.34, event: 0.41 };
    const byTimer = Math.round(sessions * between(0.35, 0.5));
    return {
      day: date.toISOString().slice(0, 10), updatedAt: new Date(Math.min(now, date.getTime() + 3600_000)).toISOString(), usersOn, sessions,
      minutesOn: Math.round(sessions * between(42, 88)), muted: rand() < 0.35 ? 1 : 0, sent,
      opened: Object.fromEntries(Object.entries(sent).map(([k, n]) => [k, Math.min(n, Math.round(n * rate[k as keyof typeof rate] * between(0.7, 1.3)))])),
      ended: { user: sessions - byTimer, timer: byTimer },
      settings: { // each phone counts once a day, however often it is turned on
        distance: share(usersOn, { near: 0.18, medium: 0.57, far: 0.25 }),
        frequency: share(usersOn, { few: 0.22, balanced: 0.63, many: 0.15 }),
        sources: share(usersOn, { favorite: 0.96, popular: 0.74, ...(trending ? { hot: 0.82, event: 0.69 } : {}) }),
        autoOff: share(usersOn, { h1: 0.12, h2: 0.52, h4: 0.23, h8: 0.05, never: 0.08 }),
        quietHours: share(usersOn, { on: 0.71, off: 0.29 }),
      },
    };
  });
}

/** Median wait per action, in ms: [before, now]. A saved guide is fetched before the tap now. */
const WAITS: { action: string; cache: string | null; ms: [number, number] }[] = [
  { action: 'launch_to_pins', cache: null, ms: [2450, 420] },
  { action: 'tap_to_first_words', cache: 'hit', ms: [1240, 74] },
  { action: 'tap_to_first_words', cache: 'miss', ms: [2380, 1490] },
  { action: 'tap_to_photos', cache: 'miss', ms: [16_900, 1050] },
  { action: 'tap_to_guide', cache: 'miss', ms: [16_800, 5900] },
  { action: 'listen_to_sound', cache: null, ms: [1650, 190] },
];

function timings(now: number, rand: () => number): ApiTiming[] {
  const { between, int, pick } = helpers(rand);
  const rows: ApiTiming[] = [];
  for (let d = 34; d >= 0; d--) {
    const fast = d < FAST_DAYS;
    for (const w of WAITS) {
      for (let i = 0; i < int(2, 6); i++) {
        const at = now - d * DAY - int(0, 20) * 3600_000 - int(0, 3599) * 1000;
        const cellular = rand() < 0.45;
        const slow = Math.exp((between(-1, 1) + between(-1, 1)) * 0.28) * (cellular ? 1.12 : 0.96); // most near the middle, a few slow ones
        rows.push({
          id: `demo-timing-${d}-${w.action}-${w.cache ?? 'any'}-${i}`, occurredAt: new Date(at).toISOString(), action: w.action,
          durationMs: Math.round(w.ms[fast ? 1 : 0] * slow), release: fast ? FAST_RELEASE : '2.0.0', cache: w.cache, network: pick([cellular ? 'cellular' : 'wifi']),
        });
      }
    }
  }
  return rows;
}

/** What the console's own pages report, so the table on Performance isn't empty in a fresh demo. */
const consoleTimings = (rand: () => number): PageTiming[] => {
  const { between } = helpers(rand);
  return PAGES.flatMap((page) =>
    Array.from({ length: 24 }, (_, i): PageTiming => ({ page, kind: i % 6 ? 'navigate' : 'load', ms: Math.round(i % 6 ? between(22, 90) : between(180, 420)) })),
  );
};

export async function seedDiscover(db: Pool, { now = Date.now(), seed = 20261224 } = {}) {
  const rand = rng(seed);
  const hot = hotPlaces(now, rand);
  const nights = events(now, rand);
  const { runs, usage } = jobs(now, rand);
  const client = await db.connect();
  try {
    await client.query('begin'); // many small inserts: one commit instead of a thousand
    await upsertHotPlaces(client, hot.today);
    await client.query('insert into hot_place_days (id, day, score) select * from unnest($1::text[], $2::date[], $3::float8[]) on conflict do nothing', [
      hot.history.map((h) => h.id), hot.history.map((h) => h.day), hot.history.map((h) => h.score),
    ]);
    await upsertLocalEvents(client, nights);
    await insertUsageRows(client, usage);
    await insertJobRuns(client, runs);
    await upsertAlertDays(client, alertStats(now, rand));
    await insertTimings(client, timings(now, rand));
    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  } finally {
    client.release();
  }
  await insertPageTimings(consoleTimings(rand));
  return { places: hot.today.length, events: nights.length, jobs: runs.length, hidden: nights.find((e) => e.hidden)! };
}
