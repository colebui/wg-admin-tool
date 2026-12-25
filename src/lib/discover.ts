// Queries behind the Discover screen: trending places, local events, walking alerts and the background
// jobs that find them (adminApi /hot, /local-events, /alert-stats, /jobs).
import { query } from './db';
import { readable } from './providers';
import { windows } from './spend';
import type { Recurrence } from './worldguide';

// ---------- Trending places ----------

/** Same words, thresholds and colors as the badge in the app (docs/UI-GUIDE.md §2). */
export const HEAT = [
  { level: 'on_fire', label: 'Red hot', from: 80, color: 'var(--red-hot)' },
  { level: 'hot', label: 'Hot', from: 60, color: 'var(--hot)' },
  { level: 'warming_up', label: 'Warming up', from: 40, color: 'var(--warming)' },
] as const;
export type HeatLevel = (typeof HEAT)[number]['level'];

/**
 * The level the backend gave a place, or the one its score means if that is a name we don't know. Null
 * for a place the backend knows but the app doesn't show: it cooled down, nobody has looked up yet why
 * its readers rose, or the attention was bad news.
 */
export function heatOf(score: number, level?: string | null): (typeof HEAT)[number] | null {
  if (level === 'none') return null;
  return HEAT.find((h) => h.level === level) ?? HEAT.find((h) => score >= h.from) ?? null;
}

/** "live_music" -> "Live music". Kinds of places and events come from the backend and may grow. */
export const categoryLabel = (category: string) => (category === 'dj' ? 'DJ' : readable(category));

export interface HotPlace {
  id: string;
  place_id: string | null;
  name: string;
  city: string | null;
  category: string | null;
  score: number;
  level: string | null;
  week_pct: number | null;
  month_pct: number | null;
  reasons: string[];
  signals: { source: string | null; label: string; value: string }[];
  source_name: string | null;
  source_url: string | null;
  first_seen_at: Date | null;
  computed_at: Date;
  /** One score per day the console has seen, oldest first, up to 30 days. Days nobody looked are missing. */
  history: { day: string; score: number }[];
}

/** Rows stay in the backend for a day after they run out. The app doesn't show them then, so neither does this. */
export const NOT_EXPIRED = '(expires_at is null or expires_at > now())';

export const hotPlaces = (limit = 300) =>
  query<HotPlace>(
    `select h.id, h.place_id, h.name, h.city, h.category, h.score, h.level, h.week_pct, h.month_pct, h.reasons, h.signals, h.source_name,
            h.source_url, h.first_seen_at, h.computed_at,
            coalesce((select jsonb_agg(jsonb_build_object('day', d.day, 'score', d.score) order by d.day)
                        from hot_place_days d where d.id = h.id and d.day > (now() at time zone 'UTC')::date - 30), '[]') as history
       from hot_places h where ${NOT_EXPIRED} order by h.score desc, h.name limit $1`,
    [limit],
  );

// ---------- Local events ----------

export interface LocalEvent {
  id: string;
  place_id: string | null;
  place_name: string;
  city: string | null;
  title: string;
  category: string | null;
  recurrence: Recurrence;
  time_zone: string | null;
  source: string | null;
  source_name: string | null;
  source_url: string | null;
  confidence: number | null;
  last_verified_at: Date | null;
  expires_at: Date | null;
  hidden: boolean;
}

export const localEvents = () => query<LocalEvent>(`select * from local_events where ${NOT_EXPIRED} order by place_name, title`);

// Formatters are made once and kept: making one takes far longer than using it, and a few cities have thousands of events.
const dayFormats = new Map<string, Intl.DateTimeFormat | null>();
function dayFormat(timeZone: string): Intl.DateTimeFormat | null {
  let format = dayFormats.get(timeZone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      format = null;
    }
    dayFormats.set(timeZone, format);
  }
  return format;
}
/** Today's date where the event is, or in UTC if its time zone is missing or unknown. */
export const dayIn = (timeZone: string | null, now = new Date()): string =>
  dayFormat(timeZone ?? 'UTC')?.format(now) ?? now.toISOString().slice(0, 10);

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

type Dated = Pick<LocalEvent, 'recurrence' | 'time_zone'>;

/** Most bars are closed then. So a weekly night is off, unless its own website lists it: the backend's rule, in isOn() there. */
const QUIET_DAYS = ['12-24', '12-25', '12-31', '01-01'];
const isOff = (r: Recurrence, day: string) =>
  !!r.notOn?.includes(day) || (r.kind === 'weekly' && QUIET_DAYS.includes(day.slice(5)) && !r.listedOn?.includes(day));
/** How far ahead the backend knows the breaks of a weekly night. */
const WEEKS_KNOWN = 6;

/** The next date (YYYY-MM-DD, local to the event) it's on, today included. Null when it's over. */
export function nextDate({ recurrence: r, time_zone }: Dated, now = new Date()): string | null {
  const today = dayIn(time_zone, now);
  const last = r.kind === 'once' ? (r.lastDate ?? r.date) : addDays(today, WEEKS_KNOWN * 7);
  const open = r.kind === 'once' ? r.weekdays : [r.weekday];
  for (let day = r.kind === 'once' && r.date > today ? r.date : today; day <= last; day = addDays(day, 1)) {
    if ((!open || open.includes(new Date(`${day}T00:00:00Z`).getUTCDay())) && !isOff(r, day)) return day;
  }
  return null;
}

/** Does it run for days or weeks, like an exhibition? */
export const isRun = (r: Recurrence) => r.kind === 'once' && r.lastDate !== undefined;

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const monthAndDay = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const shortDay = (day: string) => monthAndDay.format(new Date(`${day}T00:00:00Z`));
const listOf = new Intl.ListFormat('en-GB');

/** [0, 2, 3, 4, 5, 6] is "Tue to Sun", [1, 3] is "Mon and Wed". */
function weekdayRange(days: number[], name = (d: number) => WEEKDAYS[d]!.slice(0, 3)): string {
  // Days in a row have one first day, also over a weekend.
  const first = days.filter((d) => !days.includes((d + 6) % 7));
  if (days.length > 2 && first.length === 1) return `${name(first[0]!)} to ${name((first[0]! + days.length - 1) % 7)}`;
  return listOf.format([...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map(name));
}

/** The app's words for a weekly event: "Every Thursday", "Every Friday and Saturday", "Monday to Friday" or "Every day". */
function everyWeek(days: number[]): string {
  if (days.length === 7) return 'Every day';
  const range = weekdayRange(days, weekdayName);
  return range.includes(' to ') ? range : `Every ${range}`;
}

type ShowPart = Pick<LocalEvent, 'id' | 'title' | 'place_id' | 'place_name' | 'city' | 'recurrence' | 'hidden'>;
/**
 * Karaoke every night arrives as seven events, one for each day of the week, and people think of it as one. This puts
 * them together: the same name and hours at one place, as in the app (weekdaysOf() in its backend), and all of them
 * in the app or all hidden. Anything else is a show of its own.
 */
export function shows<T extends ShowPart>(events: T[]): T[][] {
  const found = new Map<string, T[]>();
  for (const e of events) {
    const { kind, startTime, endTime } = e.recurrence;
    const key = kind === 'weekly' ? JSON.stringify([e.place_id ?? [e.place_name, e.city], e.title.toLowerCase(), startTime, endTime, e.hidden]) : e.id;
    const show = found.get(key);
    if (show) show.push(e);
    else found.set(key, [e]);
  }
  return [...found.values()];
}
/** The days of the week a show is on, 0 for Sunday. None for a one-off. */
export const weekdaysOf = (show: Pick<LocalEvent, 'recurrence'>[]): number[] =>
  [...new Set(show.flatMap(({ recurrence: r }) => (r.kind === 'weekly' ? [r.weekday] : [])))].sort();
export const weekdayName = (day: number) => WEEKDAYS[day]!;

/**
 * When it's on, in words: "Every Thursday", "Every day", "Dec 31", "Until Jan 3, open Tue to Sun" or, before it
 * begins, "Jan 8 to Feb 20". With the other events of its show, a weekly one names all its days.
 */
export function occurs(event: Dated, now = new Date(), show: Pick<LocalEvent, 'recurrence'>[] = [event]): string {
  const { recurrence: r, time_zone } = event;
  if (r.kind === 'weekly') return everyWeek(weekdaysOf(show));
  if (!r.lastDate) return shortDay(r.date);
  const run = r.date > dayIn(time_zone, now) ? `${shortDay(r.date)} to ${shortDay(r.lastDate)}` : `Until ${shortDay(r.lastDate)}`;
  return r.weekdays ? `${run}, open ${weekdayRange(r.weekdays)}` : run;
}

export interface EventDay {
  /** "today", "tomorrow", a date (YYYY-MM-DD) in the rest of the week, or "later". */
  day: string;
  events: (LocalEvent & { date: string })[];
}

/**
 * Events grouped by the day they are next on, for the coming week, then everything after it. Today and
 * tomorrow are the ones where the event is: on a Thursday evening in New York it is Friday in Tokyo, and
 * what is on there on Friday is on today.
 */
export function upcoming(events: LocalEvent[], now = new Date()): EventDay[] {
  const groups = new Map<string, EventDay['events']>();
  for (const e of events) {
    const date = nextDate(e, now);
    if (!date) continue;
    const away = (Date.parse(date) - Date.parse(dayIn(e.time_zone, now))) / 86_400_000;
    const day = away === 0 ? 'today' : away === 1 ? 'tomorrow' : away < 7 ? date : 'later';
    const group = groups.get(day);
    if (group) group.push({ ...e, date });
    else groups.set(day, [{ ...e, date }]);
  }
  // What is there for weeks comes after what is only on that day, as in the app.
  const start = (e: LocalEvent) => (isRun(e.recurrence) ? 'C' : (e.recurrence.startTime ?? 'B'));
  const order = (day: string) => ({ today: '0', tomorrow: '1', later: '9' })[day] ?? day;
  return [...groups]
    .map(([day, list]) => ({ day, events: list.sort((a, b) => a.date.localeCompare(b.date) || start(a).localeCompare(start(b)) || a.place_name.localeCompare(b.place_name)) }))
    .sort((a, b) => order(a.day).localeCompare(order(b.day)));
}

/** "21:00" -> "9:00 PM" */
export function clock(hhmm: string | null): string | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(':').map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/**
 * How sure the backend is about an event, in words. It judges the page, not Claude's opinion: 0.9 for the
 * place's own up-to-date page, 0.75 for another site's, and 0.65 when nobody can tell how old it is. The last
 * only counts for the place itself and for whoever runs the night there, such as a quiz company. So "Unsure"
 * would only show up if that changed.
 */
export const sureness = (confidence: number | null): { label: string; tone: 'good' | 'warn' | '' } =>
  confidence === null ? { label: 'Not rated', tone: '' } : confidence >= 0.8 ? { label: 'Confirmed', tone: 'good' } : confidence >= 0.5 ? { label: 'Likely', tone: '' } : { label: 'Unsure', tone: 'warn' };

// ---------- Walking alerts ----------

/** What an alert can be about, in series order. The last two start once the app has something to send. */
export const ALERT_KINDS = [
  { key: 'favorite', label: 'Favorites', color: 'var(--series-1)' },
  { key: 'popular', label: 'Popular places', color: 'var(--series-2)' },
  { key: 'hot', label: 'Trending', color: 'var(--series-3)' },
  { key: 'event', label: 'Events', color: 'var(--series-4)' },
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number]['key'];

/** The choices in the app's Walk mode settings, in the app's words and order. */
export const ALERT_SETTINGS = [
  { key: 'distance', label: 'How close', options: [['near', 'Near, 100 m'], ['medium', 'Medium, 200 m'], ['far', 'Far, 400 m']] },
  { key: 'frequency', label: 'How often', options: [['few', 'At most every 30 min'], ['balanced', 'At most every 10 min'], ['many', 'At most every 3 min']] },
  { key: 'sources', label: 'About what', options: ALERT_KINDS.map((k) => [k.key, k.label]) },
  { key: 'autoOff', label: 'Turns itself off', options: [['h1', 'After 1 hour'], ['h2', 'After 2 hours'], ['h4', 'After 4 hours'], ['h8', 'After 8 hours'], ['never', 'Never']] },
  { key: 'quietHours', label: 'Quiet hours', options: [['on', 'On'], ['off', 'Off']] },
] as const;

export interface AlertDayRow {
  day: string;
  users_on: number;
  sessions: number;
  minutes_on: number;
  muted: number;
  sent: Record<string, number>;
  opened: Record<string, number>;
  ended: Record<string, number>;
  settings: Record<string, Record<string, number>>;
}

/** One row per day of the window, with empty days filled in. */
export const alertDays = (days: number) =>
  query<AlertDayRow>(
    `with d as (select generate_series((now() at time zone 'UTC')::date - ($1::int - 1), (now() at time zone 'UTC')::date, interval '1 day')::date as day)
     select d.day::text as day, coalesce(a.users_on, 0) as users_on, coalesce(a.sessions, 0) as sessions, coalesce(a.minutes_on, 0) as minutes_on,
            coalesce(a.muted, 0) as muted, coalesce(a.sent, '{}') as sent, coalesce(a.opened, '{}') as opened, coalesce(a.ended, '{}') as ended,
            coalesce(a.settings, '{}') as settings
       from d left join alert_days a using (day) order by d.day`,
    [days],
  );

const add = (into: Record<string, number>, from: Record<string, number>) => {
  for (const [k, n] of Object.entries(from)) into[k] = (into[k] ?? 0) + n;
};
const total = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + n, 0);

/**
 * Adds the days up. Phones can't be told apart between days, so one that is on for three days counts three
 * times in `phoneDays` (and in the settings, which each phone reports once a day), and `phonesPerDay` is
 * an average over the days with anyone on.
 */
export function alertTotals(rows: AlertDayRow[]) {
  const sum = { phoneDays: 0, sessions: 0, minutes: 0, muted: 0, sent: {} as Record<string, number>, opened: {} as Record<string, number>, ended: {} as Record<string, number>, settings: {} as Record<string, Record<string, number>> };
  for (const r of rows) {
    sum.phoneDays += r.users_on;
    sum.sessions += r.sessions;
    sum.minutes += r.minutes_on;
    sum.muted += r.muted;
    add(sum.sent, r.sent);
    add(sum.opened, r.opened);
    add(sum.ended, r.ended);
    for (const [k, v] of Object.entries(r.settings)) add((sum.settings[k] ??= {}), v);
  }
  const daysOn = rows.filter((r) => r.users_on > 0).length;
  return {
    ...sum,
    sentTotal: total(sum.sent),
    openedTotal: total(sum.opened),
    daysOn,
    phonesPerDay: daysOn ? sum.phoneDays / daysOn : 0,
  };
}

// ---------- Background jobs ----------

export interface JobStatus {
  job: string;
  runs: number;
  /** Runs that broke. One that stopped because the day's budget was used up isn't among them. */
  failed: number;
  cost: number;
  last_at: Date;
  last_ms: number;
  last_error: string | null;
  /** How the latest run went. "waiting": the day's budget for searches was used up, so it goes on tomorrow. */
  state: 'ok' | 'waiting' | 'failed';
}

/** One row per kind of background job over the last `days` days, with how its latest run went. */
export const jobStatus = (days = 30) =>
  query<JobStatus>(
    `with r as (
       select *, case when ok then 'ok' when error ilike '%budget%' then 'waiting' else 'failed' end as state
         from job_runs where occurred_at >= $1
     )
     select job, count(*)::int as runs, count(*) filter (where state = 'failed')::int as failed, sum(cost_usd)::float8 as cost, max(occurred_at) as last_at,
            (array_agg(duration_ms order by occurred_at desc))[1] as last_ms, (array_agg(error order by occurred_at desc))[1] as last_error,
            (array_agg(state order by occurred_at desc))[1] as state
       from r group by job order by last_at desc, job`,
    [windows(days).start],
  );
