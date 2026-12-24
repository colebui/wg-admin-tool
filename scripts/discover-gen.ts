// Fictional data for the Discover screen and the speed comparison: trending places with 30 days of
// history, local events, walking alerts, background jobs, the phone's own timings and the console's.
// The cities are real, every venue, event and number is made up. Links go to `.example` addresses.
import type { Pool, PoolClient } from 'pg';
import { dayIn } from '../src/lib/discover';
import { PAGES } from '../src/lib/pages';
import { insertPageTimings, type PageTiming } from '../src/lib/speed';
import {
  insertJobRuns, insertTimings, insertUsage, upsertAlertDays, upsertHotPlaces, upsertLocalEvents,
  type ApiAlertDay, type ApiHotPlace, type ApiJobRun, type ApiLocalEvent, type ApiTiming,
} from '../src/lib/worldguide';
import { FAST_DAYS, FAST_RELEASE } from './trace-gen';
import { helpers, price, PRICE_VERSION, rng } from './usage-gen';

const DAY = 86_400_000;
/** Walk mode went out this many days ago. Its trending and event alerts came with the hot meter. */
const WALK_DAYS = 26;

const CITIES: Record<string, string> = {
  'New York': 'America/New_York',
  'San Francisco': 'America/Los_Angeles',
  'Mexico City': 'America/Mexico_City',
  London: 'Europe/London',
  Lisbon: 'Europe/Lisbon',
  Tokyo: 'Asia/Tokyo',
};

/** name, city, score today, change against last week, against last month, days since it was first seen. */
const PLACES: [string, keyof typeof CITIES, number, number | null, number | null, number][] = [
  ['Ninth Lantern Ramen', 'Tokyo', 94, 212, null, 12],
  ['The Quiet Volcano', 'Mexico City', 91, 164, 310, 40],
  ['Night Heron Karaoke Lounge', 'New York', 88, 96, 240, 75],
  ['Glasshouse Nine Rooftop', 'London', 84, 131, 188, 33],
  ['Paper Comet Books', 'Lisbon', 81, 148, null, 16],
  ['Saffron Switchboard', 'New York', 77, 58, 121, 120],
  ['Moth & Marble Supper Club', 'San Francisco', 74, 71, 90, 64],
  ['Low Tide Listening Room', 'Lisbon', 72, 44, 135, 88],
  ['Bluebell Pinball Arcade', 'Tokyo', 69, 39, 82, 140],
  ['Copperline Night Market', 'Mexico City', 67, 52, 76, 51],
  ['Harbor Fig Bakery', 'San Francisco', 66, 63, null, 21],
  ['The Velvet Compass', 'London', 63, 28, 66, 200],
  ['Otter & Anvil Taproom', 'New York', 61, 33, 41, 96],
  ['Foxglove Open Air Cinema', 'Lisbon', 60, 47, 58, 45],
  ['Tin Sparrow Coffee Works', 'Tokyo', 57, 22, 49, 170],
  ['Mosaic Steps Garden', 'Mexico City', 55, 18, 37, 210],
  ['Static Orchard Records', 'London', 53, 26, 29, 110],
  ['Salt Lantern Oyster Bar', 'San Francisco', 51, 15, 44, 77],
  ['Brass Pelican Social', 'New York', 48, 12, 30, 150],
  ['Little Meridian Observatory', 'Lisbon', 46, 9, 26, 230],
  ['Union Kiln Pottery Bar', 'San Francisco', 44, 14, 19, 61],
  ['Moonlit Quarry Baths', 'Tokyo', 42, 7, 22, 99],
];

/** place, city, title, category, weekday (0 = Sunday) or days from now, start, end, how sure. */
const EVENTS: [string, keyof typeof CITIES, string, string, { weekday: number } | { inDays: number }, string | null, string | null, number][] = [
  ['Night Heron Karaoke Lounge', 'New York', 'Thursday karaoke', 'karaoke', { weekday: 4 }, '20:00', '01:00', 0.97],
  ['Night Heron Karaoke Lounge', 'New York', 'Sunday duets night', 'karaoke', { weekday: 0 }, '19:00', '23:00', 0.88],
  ['Otter & Anvil Taproom', 'New York', 'Pub quiz', 'trivia', { weekday: 2 }, '19:30', '21:30', 0.94],
  ['Otter & Anvil Taproom', 'New York', 'Bluegrass brunch', 'live_music', { weekday: 6 }, '11:00', '14:00', 0.81],
  ['Brass Pelican Social', 'New York', 'Salsa class, then dancing', 'dance', { weekday: 3 }, '20:30', '00:30', 0.9],
  ['Brass Pelican Social', 'New York', 'Vinyl Friday', 'live_music', { weekday: 5 }, '21:00', '02:00', 0.72],
  ['Saffron Switchboard', 'New York', 'Supper and stories', 'food', { weekday: 1 }, '18:30', '21:00', 0.58],
  ['Moth & Marble Supper Club', 'San Francisco', 'Jazz trio', 'live_music', { weekday: 5 }, '19:30', '22:30', 0.95],
  ['Moth & Marble Supper Club', 'San Francisco', 'Open mic', 'open_mic', { weekday: 2 }, '19:00', '22:00', 0.86],
  ['Salt Lantern Oyster Bar', 'San Francisco', 'Oyster happy hour', 'food', { weekday: 1 }, '16:00', '18:00', 0.92],
  ['Union Kiln Pottery Bar', 'San Francisco', 'Throw and sip', 'class', { weekday: 4 }, '18:00', '20:00', 0.83],
  ['Union Kiln Pottery Bar', 'San Francisco', 'Glaze night', 'class', { weekday: 6 }, '17:00', '20:00', 0.46],
  ['Harbor Fig Bakery', 'San Francisco', 'Winter bread workshop', 'class', { inDays: 9 }, '10:00', '13:00', 0.9],
  ['Copperline Night Market', 'Mexico City', 'Night market', 'market', { weekday: 5 }, '18:00', '23:30', 0.96],
  ['Copperline Night Market', 'Mexico City', 'Night market', 'market', { weekday: 6 }, '18:00', '23:30', 0.96],
  ['The Quiet Volcano', 'Mexico City', 'Son jarocho session', 'live_music', { weekday: 3 }, '20:00', '22:30', 0.79],
  ['Mosaic Steps Garden', 'Mexico City', 'Sunrise yoga', 'fitness', { weekday: 0 }, '07:00', '08:00', 0.68],
  ['Glasshouse Nine Rooftop', 'London', 'Rooftop DJ set', 'live_music', { weekday: 6 }, '20:00', '01:00', 0.91],
  ['The Velvet Compass', 'London', 'Stand-up Monday', 'comedy', { weekday: 1 }, '19:45', '22:00', 0.93],
  ['The Velvet Compass', 'London', 'Quiz and curry', 'trivia', { weekday: 3 }, '19:00', '21:30', 0.89],
  ['Static Orchard Records', 'London', 'In-store session', 'live_music', { weekday: 4 }, '18:30', '20:00', 0.62],
  ['Static Orchard Records', 'London', 'Record fair', 'market', { inDays: 16 }, '10:00', '17:00', 0.87],
  ['Low Tide Listening Room', 'Lisbon', 'Fado by candlelight', 'live_music', { weekday: 4 }, '21:30', '23:30', 0.94],
  ['Low Tide Listening Room', 'Lisbon', 'Ambient Sunday', 'live_music', { weekday: 0 }, '17:00', '20:00', 0.54],
  ['Foxglove Open Air Cinema', 'Lisbon', 'Classic film night', 'film', { weekday: 5 }, '20:30', '23:00', 0.9],
  ['Paper Comet Books', 'Lisbon', 'Poetry in two languages', 'open_mic', { weekday: 2 }, '18:30', '20:00', 0.77],
  ['Little Meridian Observatory', 'Lisbon', 'Public star viewing', 'class', { inDays: 5 }, '21:00', '23:30', 0.95],
  ['Bluebell Pinball Arcade', 'Tokyo', 'Pinball league', 'games', { weekday: 3 }, '19:00', '22:00', 0.85],
  ['Bluebell Pinball Arcade', 'Tokyo', 'High score Saturday', 'games', { weekday: 6 }, '15:00', '21:00', 0.71],
  ['Tin Sparrow Coffee Works', 'Tokyo', 'Latte art throwdown', 'food', { inDays: 13 }, '18:00', '20:30', 0.82],
  ['Moonlit Quarry Baths', 'Tokyo', 'Silent soak', 'wellness', { weekday: 1 }, '20:00', '22:00', 0.41],
];

const slug = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-');
const site = (place: string) => `https://${slug(place).replace(/-/g, '')}.example/`;

function hotPlaces(now: number, rand: () => number): { today: ApiHotPlace[]; history: { id: string; day: string; score: number }[] } {
  const { between, int } = helpers(rand);
  const history: { id: string; day: string; score: number }[] = [];
  const today = PLACES.map(([name, city, score, weekPct, monthPct, age]): ApiHotPlace => {
    const id = slug(name);
    // A slow start, then a climb toward today's score that is steeper the more it grew this week.
    const days = Math.min(30, age);
    const base = score * (weekPct && weekPct > 100 ? 0.28 : 0.55);
    const bend = weekPct && weekPct > 100 ? 3.2 : 1.6;
    for (let i = days - 1; i >= 1; i--) {
      const t = 1 - i / days;
      history.push({ id, day: new Date(now - i * DAY).toISOString().slice(0, 10), score: Math.max(4, Math.min(99, base + (score - base) * t ** bend + between(-3, 3))) });
    }
    const isNew = age <= 30;
    return {
      id, placeId: `ChIJ-demo-${id}`.slice(0, 40), name, city, score,
      level: score >= 80 ? 'on_fire' : score >= 60 ? 'hot' : 'warming_up',
      trend: { weekPct, monthPct },
      reasons: [
        ...(isNew ? [`New: first noticed ${age} days ago`] : []),
        ...(weekPct && weekPct > 90 ? ['Up a lot this week'] : weekPct && weekPct > 30 ? ['Up this week'] : ['Climbing slowly']),
        ...(EVENTS.some(([place]) => place === name) ? ['Has regular events'] : []),
      ],
      signals: [
        { source: 'world_guide', label: 'Guide opens', value: `${int(20, 60) + Math.round(score / 2)} this week` },
        ...(weekPct !== null ? [{ source: 'wikipedia', label: 'Wikipedia page views', value: `+${Math.round(weekPct * between(0.6, 1.1))}% in a week` }] : []),
        ...(isNew ? [{ source: 'new_places', label: 'New places lists', value: `on ${int(2, 6)} of them` }] : [{ source: 'mentions', label: 'Mentions on the web', value: `${int(4, 40)} this month` }]),
      ],
      computedAt: new Date(now - 3 * 3600_000).toISOString(),
      firstSeenAt: new Date(now - age * DAY).toISOString(),
    };
  });
  return { today, history };
}

function events(now: number, rand: () => number): ApiLocalEvent[] {
  const { int } = helpers(rand);
  return EVENTS.map(([placeName, city, title, category, on, startTime, endTime, confidence], i) => {
    const timeZone = CITIES[city]!;
    const at = { startTime, endTime };
    return {
      id: `${slug(placeName)}-${slug(title)}-${'weekday' in on ? on.weekday : 'once'}`,
      placeId: `ChIJ-demo-${slug(placeName)}`.slice(0, 40), placeName, city, title, category,
      recurrence: 'weekday' in on ? { kind: 'weekly', weekday: on.weekday, ...at } : { kind: 'once', date: dayIn(timeZone, new Date(now + on.inDays * DAY)), ...at },
      timeZone, source: i % 4 === 3 ? 'events_calendar' : 'venue_website', sourceUrl: `${site(placeName)}events`, confidence,
      lastVerifiedAt: new Date(now - int(1, 12) * DAY).toISOString(), expiresAt: new Date(now + int(14, 40) * DAY).toISOString(),
      hidden: title === 'Glaze night', // one an editor already took out of the app
    };
  });
}

/** One run a day of each job, with the Claude calls the event job paid for. */
function jobs(now: number, rand: () => number) {
  const { between, int } = helpers(rand);
  const runs: ApiJobRun[] = [];
  const usage: Parameters<typeof insertUsage>[1] = [];
  for (let d = FAST_DAYS + 12; d >= 0; d--) {
    const at = (hour: number) => new Date(Date.UTC(new Date(now - d * DAY).getUTCFullYear(), new Date(now - d * DAY).getUTCMonth(), new Date(now - d * DAY).getUTCDate(), hour, int(0, 4), int(0, 59)));
    const day = new Date(now - d * DAY).toISOString().slice(0, 10);
    const scored = at(4);
    if (scored.getTime() <= now) runs.push({ id: `hot_scores-${day}`, job: 'hot_scores', occurredAt: scored.toISOString(), durationMs: between(18_000, 42_000), ok: true, itemsRead: int(380, 460), itemsWritten: PLACES.length, costUsd: 0, error: null });
    const found = at(5);
    if (found.getTime() > now) continue;
    const failed = d === 6;
    const id = `event_discovery-${day}`;
    let cost = 0;
    for (let i = 0; i < (failed ? 2 : int(5, 8)); i++) {
      const inputTokens = int(14_000, 36_000);
      const outputTokens = int(700, 1900);
      const costUsd = Math.round(price.sonnet(inputTokens, 0, outputTokens) * 1e6) / 1e6;
      cost += costUsd;
      usage.push({ id: `${id}-${i}`, uid: 'system', occurredAt: new Date(found.getTime() + i * 9000).toISOString(), provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'event_discovery', inputTokens, outputTokens, costUsd, priceVersion: PRICE_VERSION, requestId: id });
    }
    runs.push({
      id, job: 'event_discovery', occurredAt: found.toISOString(), durationMs: failed ? 121_400 : between(48_000, 96_000), ok: !failed,
      itemsRead: failed ? 9 : int(40, 72), itemsWritten: failed ? 0 : int(6, 19), costUsd: cost, error: failed ? 'Timed out reading 4 of 6 cities. Yesterday’s events were kept.' : null,
    });
  }
  return { runs, usage };
}

function alertStats(now: number, rand: () => number): ApiAlertDay[] {
  const { between, int } = helpers(rand);
  const share = (n: number, parts: Record<string, number>) => Object.fromEntries(Object.entries(parts).map(([k, p]) => [k, Math.round(n * p * between(0.8, 1.2))]));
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
      settings: {
        distance: share(sessions, { near: 0.18, medium: 0.57, far: 0.25 }),
        frequency: share(sessions, { few: 0.22, balanced: 0.63, many: 0.15 }),
        sources: share(sessions, { favorite: 0.96, popular: 0.74, ...(trending ? { hot: 0.82, event: 0.69 } : {}) }),
        autoOff: share(sessions, { h1: 0.12, h2: 0.52, h4: 0.23, h8: 0.05, never: 0.08 }),
        quietHours: share(sessions, { on: 0.71, off: 0.29 }),
      },
    };
  });
}

/** Median wait per action, in ms: [before, now], and how far the slow end reaches. */
const WAITS: { action: string; cache: string | null; ms: [number, number] }[] = [
  { action: 'launch_to_pins', cache: null, ms: [2450, 420] },
  { action: 'tap_to_first_words', cache: 'hit', ms: [980, 74] },
  { action: 'tap_to_first_words', cache: 'miss', ms: [2380, 1290] },
  { action: 'tap_to_guide', cache: 'hit', ms: [1040, 81] },
  { action: 'tap_to_guide', cache: 'miss', ms: [16_800, 11_900] },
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
          durationMs: Math.round(w.ms[fast ? 1 : 0] * slow), release: fast ? FAST_RELEASE : null, cache: w.cache, network: pick([cellular ? 'cellular' : 'wifi']),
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

export async function seedDiscover(db: Pool | PoolClient, { now = Date.now(), seed = 20261224 } = {}) {
  const rand = rng(seed);
  const hot = hotPlaces(now, rand);
  await upsertHotPlaces(db, hot.today);
  await db.query('insert into hot_place_days (id, day, score) select * from unnest($1::text[], $2::date[], $3::float8[]) on conflict do nothing', [
    hot.history.map((h) => h.id), hot.history.map((h) => h.day), hot.history.map((h) => h.score),
  ]);
  const localEvents = await upsertLocalEvents(db, events(now, rand));
  const { runs, usage } = jobs(now, rand);
  await insertUsage(db, usage);
  await insertJobRuns(db, runs);
  await upsertAlertDays(db, alertStats(now, rand));
  await insertTimings(db, timings(now, rand));
  await insertPageTimings(consoleTimings(rand));
  return { places: hot.today.length, events: localEvents, jobs: runs.length };
}
