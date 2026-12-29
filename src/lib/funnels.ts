// What people do with the app during their free days: where they stop, what they try, in which order and how long after.
//
// It counts people who opened World Guide for the first time in the last 7, 30 or 90 days. Everyone who had it before,
// signed in to an account they already had, or brought free days along from another phone is left out, because for them
// it isn't the start of a trial. The page has a view of its own for them. A funnel asks for its steps in this order, so
// someone who did the third without the second counts for the first only. Where the app has a shortcut past a step, the
// stage names it too.
import { one, query } from './db';
import { windows } from './spend';

/** The backend only says on which day a journey began, so anyone who was away this long has stopped. */
export const QUIET_DAYS = 7;
export const FREE_DAYS = 5;

// ---------- The funnels ----------

interface Stage {
  label: string;
  /** Any of these steps will do. "listen.reached 50" is that step with that detail. */
  any?: string[];
  /** Or: this many free days were used. */
  used?: number;
}
interface FunnelDef {
  id: string;
  label: string;
  stages: Stage[];
}

/** What starts a free day: a guide or an answer from the planner. */
const STARTS_A_DAY = ['place.opened', 'listen.tapped', 'listen.autoplayed', 'plan.asked'];

export const TRIAL: FunnelDef = {
  id: 'trial',
  label: 'Through the free trial',
  stages: [
    { label: 'Tapped Get started', any: ['setup.started'] },
    { label: 'Finished setup', any: ['setup.finished'] },
    { label: 'Saw places on the map', any: ['map.places_shown'] },
    { label: 'Opened a place, or asked the planner', any: STARTS_A_DAY },
    ...Array.from({ length: FREE_DAYS }, (_, i) => ({ label: `Free day ${i + 1}`, used: i + 1 })),
    { label: 'Came back when the free days were over', any: ['trial.used_up'] },
    { label: 'Saw World Guide Plus', any: ['plus.shown'] },
    { label: 'Subscribed after that', any: ['plus.subscribed'] },
  ],
};

/** One or two for each thing in the app, in the order someone meets them. */
export const FUNNELS: FunnelDef[] = [
  { id: 'setup', label: 'Setup', stages: [
    { label: 'Tapped Get started', any: ['setup.started'] },
    { label: 'Past the location page', any: ['setup.location_continued'] },
    { label: 'Past the interests', any: ['setup.interests_continued'] },
    { label: 'Finished setup', any: ['setup.finished'] },
  ] },
  { id: 'map', label: 'From the map to a guide', stages: [
    { label: 'Saw places on the map', any: ['map.places_shown'] },
    { label: 'Tapped one', any: ['map.pin_tapped'] },
    { label: 'Opened it', any: ['place.opened card'] },
    { label: 'Got the guide', any: ['place.guide_shown'] },
    { label: 'Read it to the end', any: ['place.read_to_end'] },
  ] },
  { id: 'listen', label: 'Listening', stages: [
    { label: 'Tapped or opened a place', any: ['map.pin_tapped', 'place.opened'] }, // a place's card on the map has Listen, too
    { label: 'Started to listen', any: ['listen.tapped', 'listen.autoplayed'] },
    { label: 'Heard the voice', any: ['listen.heard'] },
    { label: 'Heard a quarter', any: ['listen.reached 25'] },
    { label: 'Heard half', any: ['listen.reached 50'] },
    { label: 'Heard three quarters', any: ['listen.reached 75'] },
    { label: 'Heard all of it', any: ['listen.finished'] },
  ] },
  { id: 'search', label: 'Searching for a place', stages: [
    { label: 'Opened Search', any: ['tab.tapped search'] },
    { label: 'Typed something', any: ['search.typed'] },
    { label: 'Searched, or picked a suggestion', any: ['search.submitted', 'search.suggestion_picked'] },
    { label: 'Opened a place or a city they found', any: ['place.opened result', 'place.opened suggestion', 'search.city_picked'] },
    { label: 'Got the guide', any: ['place.guide_shown'] },
  ] },
  { id: 'favorite', label: 'Favorites', stages: [
    { label: 'Tapped or opened a place', any: ['map.pin_tapped', 'place.opened'] },
    { label: 'Added a favorite', any: ['favorite.added'] },
    { label: 'Went to Saved', any: ['tab.tapped saved'] },
    { label: 'Opened Favorites', any: ['list.opened favorites'] },
    { label: 'Opened a place from there', any: ['place.opened list'] },
  ] },
  { id: 'list', label: 'Lists', stages: [
    { label: 'Tapped Add to list or New list, or saved a plan', any: ['list.picker_opened', 'list.new_tapped', 'plan.saved'] },
    { label: 'Created a list', any: ['list.created'] },
    { label: 'Added a place to it', any: ['list.place_added'] },
    { label: 'Opened the list', any: ['list.opened own'] },
    { label: 'Used it: a place, the map or a plan', any: ['place.opened list', 'list.map_tapped', 'list.plan_tapped'] },
  ] },
  { id: 'account', label: 'Signing up', stages: [
    { label: 'Opened Settings', any: ['settings.opened'] },
    { label: 'Tapped Apple or email', any: ['account.apple_tapped', 'account.email_opened'] },
    { label: 'Signed up', any: ['account.signed_up'] },
  ] },
  { id: 'email', label: 'Signing up with email', stages: [
    { label: 'Opened the page for it', any: ['account.email_opened'] },
    { label: 'Typed an email address', any: ['account.typed'] },
    { label: 'Sent the form', any: ['account.email_submitted'] },
    { label: 'Signed up', any: ['account.signed_up email'] },
  ] },
  { id: 'plan', label: 'Trip planner', stages: [
    { label: 'Opened it', any: ['plan.opened'] },
    { label: 'Typed, picked an example or came with a list', any: ['plan.typed', 'plan.starter_picked', 'plan.asked'] }, // a list asks by itself
    { label: 'Got an answer', any: ['plan.answered'] },
    { label: 'Used it: opened a place, saved or shared', any: ['place.opened plan', 'plan.saved', 'plan.shared'] },
  ] },
  { id: 'discover', label: 'Discover', stages: [
    { label: 'Opened Discover', any: ['tab.tapped discover', 'list.find_places_tapped', 'search.city_picked'] }, // the last two lead there
    { label: 'Opened a place or an event there', any: ['place.opened interest', 'place.opened hot', 'event.opened'] },
    { label: 'Got a guide', any: ['place.guide_shown'] },
  ] },
  { id: 'city', label: 'Another city', stages: [
    { label: 'Opened the list of cities', any: ['city.opened'] },
    { label: 'Picked one', any: ['city.popular_picked', 'city.suggestion_picked'] },
    { label: 'Opened a place there', any: ['place.opened'] },
  ] },
  { id: 'event', label: 'Events', stages: [
    { label: 'Opened an event', any: ['event.opened'] },
    { label: 'Tapped Add to Calendar', any: ['event.calendar_tapped'] },
    { label: 'Saved it', any: ['event.calendar_saved'] },
  ] },
  { id: 'route', label: 'Directions', stages: [
    { label: 'Asked for directions', any: ['route.asked'] },
    { label: 'Picked a way to get there', any: ['route.picked'] },
    { label: 'Went on in Maps', any: ['route.maps_opened'] },
  ] },
  { id: 'walk', label: 'Walk mode', stages: [
    { label: 'Opened it, or turned it on right away', any: ['walk.opened', 'setup.finished walk_mode', 'walk.on'] }, // with Siri or its button's menu
    { label: 'Turned it on', any: ['walk.on'] },
    { label: 'Got an alert', any: ['walk.alerted'] },
    { label: 'Tapped an alert', any: ['walk.alert_tapped'] },
  ] },
  { id: 'plus', label: 'World Guide Plus', stages: [
    { label: 'Saw it', any: ['plus.shown'] },
    { label: 'Saw the prices', any: ['plus.prices_shown'] },
    { label: 'Tapped Subscribe', any: ['plus.subscribe_tapped'] },
    { label: 'Subscribed', any: ['plus.subscribed'] },
  ] },
];

/** Single things to do, in no order. The page sorts them by when people get to them. */
export const THINGS: { label: string; any: string[] }[] = [
  { label: 'Got a guide', any: ['place.guide_shown'] },
  { label: 'Read a guide to its end', any: ['place.read_to_end'] },
  { label: 'Listened to a guide', any: ['listen.heard'] },
  { label: 'Listened to the end', any: ['listen.finished'] },
  { label: 'Searched for a place', any: ['search.submitted', 'search.suggestion_picked'] },
  { label: 'Added a favorite', any: ['favorite.added'] },
  { label: 'Created a list', any: ['list.created'] },
  { label: 'Signed up', any: ['account.signed_up'] },
  { label: 'Looked at another city', any: ['city.popular_picked', 'city.suggestion_picked', 'search.city_picked'] },
  { label: 'Asked the trip planner', any: ['plan.asked'] },
  { label: 'Turned on Walk mode', any: ['walk.on'] },
  { label: 'Asked for directions', any: ['route.asked'] },
  { label: 'Opened an event', any: ['event.opened'] },
  { label: 'Tapped Share', any: ['place.shared', 'event.shared', 'plan.shared'] },
  { label: 'Saw World Guide Plus', any: ['plus.shown'] },
  { label: 'Subscribed', any: ['plus.subscribed'] },
];

// ---------- The people ----------

/** Someone who used the app, as far as the console knows them: by a random number. All times are in seconds since the first step. */
export interface Person {
  id: string;
  /** `new`, or what they had before: the app (`update`, `back`, `signed_out`), an `account`, or free `days` used on another phone. */
  began: string;
  startedOn: string;
  release: string | null;
  steps: number;
  visits: number;
  /** Days between the first and the last time the app was on screen. */
  days: number;
  /** When it was on screen last, and how long the first visit was. */
  lastAt: number;
  firstVisit: number;
  /** Free days used. */
  used: number;
  gotGuide: boolean;
  subscribed: boolean;
  /** The last thing they did, other than leaving. */
  lastStep: string | null;
  lastDetail: string | null;
  lastScreen: string | null;
}

/** Whose steps: of people on their trial, or of those who had the app or an account before. */
export type Who = 'new' | 'before';

/** Everyone who began in the last `days` days, the latest first. */
export async function people(days: number, who: Who = 'new'): Promise<Person[]> {
  return query<Person>(
    // An alert comes without anybody doing something. Such steps have no screen.
    `select j.id, h.began, j.started_on::text as "startedOn", j.release, s.steps, s.visits, s.days, s."lastAt", s."firstVisit", s.used, s."gotGuide", s.subscribed,
            l.step as "lastStep", l.detail as "lastDetail", l.screen as "lastScreen"
       from journeys j
       cross join lateral (
         select count(*)::int as steps, max(visit) as visits,
                coalesce(max(day) filter (where screen is not null), 0) as days, coalesce(max(at_seconds) filter (where screen is not null), 0) as "lastAt",
                coalesce(max(at_seconds) filter (where visit = 1 and screen is not null), 0) as "firstVisit", coalesce(max(used), 0) as used,
                bool_or(step = 'place.guide_shown') as "gotGuide", bool_or(step = 'plus.subscribed') as subscribed, bool_or(step = 'account.signed_in') as "hadAccount",
                min(n) filter (where used > 0) as "firstUsed", min(n) filter (where step = any($2::text[])) as "firstAsked"
           from journey_steps where journey = j.id
       ) s
       cross join lateral (
         select case when j.began <> 'new' then j.began when s."hadAccount" then 'account'
                     when s."firstUsed" is null or s."firstUsed" > s."firstAsked" then 'new' else 'days' end as began
       ) h
       left join lateral (
         select step, detail, screen from journey_steps
          where journey = j.id and screen is not null and step not in ('app.opened', 'app.left', 'screen.closed') order by n desc limit 1
       ) l on true
      where (h.began = 'new') = $3 and j.started_on >= $1::date and s.steps > 0
      order by j.started_on desc, s."lastAt" desc, j.id`,
    [firstDay(days), STARTS_A_DAY, who === 'new'],
  );
}

const firstDay = (days: number) => windows(days).start.toISOString().slice(0, 10);

/** How many more began in that time, besides those counted already. */
export async function others(days: number, counted: number): Promise<number> {
  const row = await one<{ n: number }>('select count(*)::int as n from journeys where started_on >= $1::date', [firstDay(days)]);
  return row!.n - counted;
}

export const hasJourneys = async () => (await one('select 1 from journeys limit 1')) !== undefined;

/** Days since the trial began. */
const age = (p: Pick<Person, 'startedOn'>, now: number) => Math.floor((now - Date.parse(`${p.startedOn}T00:00:00Z`)) / 86_400_000);
/** Whole days since someone last had the app on screen. The day it began is all we know of the calendar, so it can be one off. */
export const quietFor = (p: Pick<Person, 'startedOn' | 'lastAt'>, now = Date.now()) => age(p, now) - Math.floor(p.lastAt / 86_400);
/** Gone for good, as far as anyone can tell. A subscriber who takes a break isn't. */
export const hasStopped = (p: Person, now = Date.now()) => !p.subscribed && quietFor(p, now) >= QUIET_DAYS;

// ---------- Counting ----------

export interface StageCount {
  label: string;
  people: number;
  /** Seconds, typically (median): since the step before, and since the very first step in the app. */
  after: number | null;
  at: number | null;
}
export interface Funnel {
  id: string;
  label: string;
  stages: StageCount[];
}

/**
 * SQL: how far each person got in each funnel, and when. For the first stage it's the first step that fits, and for
 * each one after it the first that fits and didn't come earlier. One step can do for two stages: Siri opens Walk mode and
 * turns it on in one go, and someone who used up two free days on another phone begins both at once.
 */
const REACHED = `
  with recursive stage as materialized (
    select * from jsonb_to_recordset($2::jsonb) as d(funnel text, k int, steps text[], matches text[], used int)
  ), reached as (
    select p.id as journey, d.funnel, d.k, m.n, m.at_seconds, null::int as before
      from unnest($1::text[]) as p(id) cross join stage d cross join lateral (${next('p.id', '0')}) m
     where d.k = 1
    union all
    select r.journey, r.funnel, d.k, m.n, m.at_seconds, r.at_seconds
      from reached r join stage d on d.funnel = r.funnel and d.k = r.k + 1 cross join lateral (${next('r.journey', 'r.n')}) m
  )`;
function next(journey: string, after: string): string {
  return `
    (select s.n, s.at_seconds from journey_steps s
      where s.journey = ${journey} and s.n >= ${after} and s.step = any(d.steps) and (s.step = any(d.matches) or s.step || ' ' || s.detail = any(d.matches))
      order by s.n limit 1)
    union all
    (select s.n, s.at_seconds from journey_steps s where d.used is not null and s.journey = ${journey} and s.n >= ${after} and s.used >= d.used order by s.n limit 1)`;
}

const stagesOf = (defs: Pick<FunnelDef, 'id' | 'stages'>[]) => JSON.stringify(defs.flatMap((f) => f.stages.map((s, i) => ({
  funnel: f.id, k: i + 1, steps: s.any ? [...new Set(s.any.map((m) => m.split(' ')[0]))] : null, matches: s.any ?? null, used: s.used ?? null,
}))));

/** How many of these people got to each stage of each funnel, and how long it took them. */
export async function countFunnels(defs: FunnelDef[], ids: string[]): Promise<Funnel[]> {
  const rows = await query<{ funnel: string; k: number; people: number; after: number | null; at: number }>(
    `${REACHED}
     select funnel, k, count(*)::int as people, percentile_cont(0.5) within group (order by at_seconds - before) as after, percentile_cont(0.5) within group (order by at_seconds) as at
       from reached group by funnel, k`,
    [ids, stagesOf(defs)],
  );
  return defs.map((f) => ({
    id: f.id, label: f.label,
    stages: f.stages.map((s, i) => {
      const row = rows.find((r) => r.funnel === f.id && r.k === i + 1);
      return { label: s.label, people: row?.people ?? 0, after: row?.after ?? null, at: row?.at ?? null };
    }),
  }));
}

/** The furthest stage of the trial that each person got to, from 1 on. */
export async function trialStages(ids: string[]): Promise<Record<string, number>> {
  const rows = await query<{ journey: string; k: number }>(`${REACHED} select journey, max(k) as k from reached group by journey`, [ids, stagesOf([TRIAL])]);
  return Object.fromEntries(rows.map((r) => [r.journey, r.k]));
}

export interface ThingCount {
  label: string;
  people: number;
  /** Seconds from the first step in the app to the first time, typically (median). */
  at: number | null;
  /** Of those who did it on their first day: how many there are, and how many came back on another. */
  firstDay: number;
  cameBack: number;
}

/** What people do at some point, whatever came before it. Sorted by when they get to it. */
export async function countThings(ids: string[]): Promise<ThingCount[]> {
  const rows = await query<{ label: string; people: number; at: number; firstDay: number; cameBack: number }>(
    `with thing as (
       select x.label, m.step, m.detail from jsonb_to_recordset($2::jsonb) as x(label text, "any" text[]) cross join lateral (select split_part(a, ' ', 1) as step, nullif(split_part(a, ' ', 2), '') as detail from unnest(x."any") a) m
     ), first as (
       select t.label, s.journey, min(s.at_seconds) as at, min(s.day) as day
         from thing t join journey_steps s on s.step = t.step and (t.detail is null or s.detail = t.detail) where s.journey = any($1::text[]) group by t.label, s.journey
     ), back as (
       select journey, max(day) filter (where screen is not null) > 0 as came from journey_steps where journey = any($1::text[]) group by journey
     )
     select label, count(*)::int as people, percentile_cont(0.5) within group (order by at) as at, count(*) filter (where day = 0)::int as "firstDay",
            count(*) filter (where day = 0 and came)::int as "cameBack"
       from first join back using (journey) group by label`,
    [ids, JSON.stringify(THINGS)],
  );
  const found = new Map(rows.map((r) => [r.label, r]));
  return THINGS.map((t) => found.get(t.label) ?? { label: t.label, people: 0, at: null, firstDay: 0, cameBack: 0 })
    .sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
}

export interface StepCount {
  step: string;
  people: number;
  times: number;
  /** Seconds from the first step in the app to the first time, typically (median). */
  at: number;
  /** What it was about, by how many people. */
  details: { detail: string; people: number }[];
}

/** Every step anyone of these people took. */
export async function countSteps(ids: string[]): Promise<StepCount[]> {
  return query<StepCount>(
    `with mine as (select * from journey_steps where journey = any($1::text[])),
     first as (select step, journey, count(*) as times, min(at_seconds) as at from mine group by step, journey),
     about as (select step, detail, count(distinct journey)::int as people from mine where detail is not null group by step, detail)
     select step, count(*)::int as people, sum(times)::int as times, percentile_cont(0.5) within group (order by at) as at,
            coalesce((select jsonb_agg(jsonb_build_object('detail', a.detail, 'people', a.people) order by a.people desc, a.detail) from about a where a.step = first.step), '[]') as details
       from first group by step order by people desc, times desc, step`,
    [ids],
  );
}

// ---------- The page ----------

export interface TrialStage extends StageCount {
  /** Got no further: gone for a week or more, seen since then and so perhaps still on their way, or subscribed already. */
  stopped: number;
  open: number;
  subscribed: number;
}

/** Where along the trial people stopped. `reached` is the furthest stage of each. */
export function whereTheyStopped(trial: Funnel, reached: Record<string, number>, found: Person[], now = Date.now()): TrialStage[] {
  return trial.stages.map((stage, i) => {
    const here = i === trial.stages.length - 1 ? [] : found.filter((p) => reached[p.id] === i + 1);
    const [stopped, subscribed] = [here.filter((p) => hasStopped(p, now)).length, here.filter((p) => p.subscribed).length];
    return { ...stage, stopped, subscribed, open: here.length - stopped - subscribed };
  });
}

/** Out of those who began that long ago: how many used the app again on that day or later. */
export function howLongTheyStay(found: Person[], now = Date.now()): { day: number; of: number; stayed: number }[] {
  return [1, 2, 3, 5, 7, 14, 30].map((day) => {
    const old = found.filter((p) => age(p, now) >= day);
    return { day, of: old.length, stayed: old.filter((p) => p.days >= day).length };
  }).filter((r) => r.of);
}

/** The most common values, with how many people each is for. */
export function mostCommon<T>(values: T[], limit: number): { value: T; people: number }[] {
  const counts = new Map<T, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, people: n })).sort((a, b) => b.people - a.people).slice(0, limit);
}

export const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2;
};

/** Everything the Funnels page shows. `others` is how many are in the other view. */
export async function funnelsPage(days: number, who: Who = 'new') {
  const found = await people(days, who);
  const ids = found.map((p) => p.id);
  const [left, [trial, ...funnels], reached, things, steps] = await Promise.all([
    others(days, ids.length), countFunnels([TRIAL, ...FUNNELS], ids), trialStages(ids), countThings(ids), countSteps(ids),
  ]);
  return { people: found, others: left, trial: whereTheyStopped(trial!, reached, found), funnels, reached, things, steps };
}

// ---------- One person ----------

export interface JourneyStep {
  n: number;
  at: number;
  visit: number;
  day: number;
  used: number | null;
  screen: string | null;
  step: string;
  detail: string | null;
}
export interface Journey {
  id: string;
  began: string;
  startedOn: string;
  release: string | null;
  /** How many there are. The page only gets the first ones of a very long journey. */
  total: number;
  steps: JourneyStep[];
}

const MOST_STEPS = 1500;

export async function journey(id: string): Promise<Journey | null> {
  const head = await one<Omit<Journey, 'steps'>>(
    'select id, began, started_on::text as "startedOn", release, (select count(*)::int from journey_steps where journey = $1) as total from journeys where id = $1', [id]);
  if (!head) return null;
  const steps = await query<JourneyStep>(
    'select n, at_seconds as at, visit, day, used, screen, step, detail from journey_steps where journey = $1 order by n limit $2', [id, MOST_STEPS]);
  return { ...head, steps };
}
