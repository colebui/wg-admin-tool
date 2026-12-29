import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { resetDb } from './helpers';
import FunnelsPage from '@/app/(console)/funnels/page';
import VisitorPage from '@/app/(console)/funnels/[id]/page';
import { sha256 } from '@/lib/crypto';
import { closePool, one, pool, query } from '@/lib/db';
import { insertJourneys, NOT_DEPLOYED, type ApiStep } from '@/lib/worldguide';
import {
  countFunnels, countSteps, countThings, FUNNELS, funnelsPage, hasStopped, howLongTheyStay, journey, median, mostCommon, others, people, quietFor, THINGS, TRIAL, trialStages,
} from '@/lib/funnels';
import { AREAS, areaOf, detailLabel, screenLabel, stepLabel, STEPS } from '@/lib/journey-steps';
import { timeSpan } from '@/lib/format';

const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => {}, prefetch: () => {} }), usePathname: () => '/funnels', useSearchParams: () => new URLSearchParams(),
  notFound: () => { throw new Error('404'); }, redirect: (to: string) => { throw new Error(`to ${to}`); },
}));

const DAY = 86_400;
const day = (ago: number) => new Date(Date.now() - ago * DAY * 1000).toISOString().slice(0, 10);

/** "search.submitted", or "place.opened card" with its detail, and the second it happened. The rest stays as it was in the step before. */
type Taken = [step: string, at: number, rest?: Partial<ApiStep>];
async function add(id: string, startedAgo: number, taken: Taken[], began = 'new') {
  let last: Partial<ApiStep> = { visit: 1, day: 0, used: 0, screen: 'map' };
  const steps = taken.map(([name, at, rest], i) => {
    last = { ...last, ...rest };
    const [step, detail = null] = name.split(' ');
    return { ...last, n: i + 1, at, step: step!, detail };
  });
  await insertJourneys(pool(), [{ id: `report-${id}`, occurredAt: '', journey: id, began, startedOn: day(startedAgo), release: '2.3', steps }]);
}

/** Setup, the map, and a first place, which starts the first free day. */
const start: Taken[] = [['app.opened', 0], ['setup.started', 5], ['setup.location_continued', 9], ['setup.interests_continued', 20], ['setup.finished not_now', 30], ['map.places_shown', 34]];
const firstPlace: Taken[] = [...start, ['map.pin_tapped', 40], ['place.opened card', 44], ['place.guide_shown', 47, { used: 1, screen: 'place' }]];

beforeAll(async () => {
  await resetDb();
  await add('looked', 20, [...start, ['app.left', 60]]);
  await add('one-place', 12, [...firstPlace, ['app.left', 100]]);
  await add('two-days', 10, [
    ...firstPlace, ['listen.tapped', 60], ['listen.heard', 63], ['listen.reached 25', 90], ['app.left', 120],
    ['app.opened', DAY, { visit: 2, day: 1, screen: 'map' }], ['place.opened card', DAY + 10], ['trial.day_started 2', DAY + 12, { used: 2, screen: 'place' }], ['favorite.added', DAY + 30],
  ]);
  // Began yesterday, so nobody knows yet whether that was all.
  await add('fresh', 1, [...firstPlace, ['search.submitted', 200]]);
  await add('all-the-way', 30, [
    ...firstPlace,
    ...[2, 3, 4, 5].map((d): Taken => ['trial.day_started ' + d, (d - 1) * DAY, { used: d, visit: d, day: d - 1 }]),
    ['trial.used_up', 5 * DAY, { day: 5, visit: 6 }], ['plus.shown', 5 * DAY + 5, { screen: 'plus' }], ['plus.subscribe_tapped year', 5 * DAY + 20], ['plus.subscribed', 5 * DAY + 60],
  ]);
  // None of these is someone's first look at the app.
  await add('had-it-before', 5, firstPlace, 'update');
  await add('installed-again', 5, firstPlace, 'back');
  await add('has-an-account', 5, [...start, ['account.signed_in apple', 50]]);
  await add('other-phone', 5, [...start, ['tab.tapped discover', 50, { used: 3 }], ['place.opened interest', 60]]);
  await add('long-ago', 40, firstPlace);
});
afterAll(closePool);

describe('the people on their trial', () => {
  it('are those who opened the app for the first time, the latest first', async () => {
    const found = await people(30);
    expect(found.map((p) => p.id)).toEqual(['fresh', 'two-days', 'one-place', 'looked']); // the one of 30 days ago just missed it: today is one of the 30
    expect(await others(30, found.length)).toBe(4);
    expect((await people(90)).map((p) => p.id)).toEqual(['fresh', 'two-days', 'one-place', 'looked', 'all-the-way', 'long-ago']);
    expect((await people(7)).map((p) => p.id)).toEqual(['fresh']);
  });

  it('are apart from everyone who had the app, an account or free days before', async () => {
    const found = await people(30, 'before');
    expect(found.map((p) => [p.id, p.began])).toEqual([['other-phone', 'days'], ['has-an-account', 'account'], ['had-it-before', 'update'], ['installed-again', 'back']]);
    expect(await others(30, found.length)).toBe(4);
    expect(new Set((await people(90)).map((p) => p.began))).toEqual(new Set(['new']));
  });

  it('come with how long they stayed and what they did last', async () => {
    const [, twoDays, onePlace, looked] = await people(30);
    expect(twoDays).toMatchObject({ startedOn: day(10), release: '2.3', visits: 2, days: 1, lastAt: DAY + 30, firstVisit: 120, used: 2, gotGuide: true, subscribed: false, lastStep: 'favorite.added', lastDetail: null, lastScreen: 'place' });
    expect(onePlace).toMatchObject({ steps: 10, lastStep: 'place.guide_shown' }); // leaving isn't doing something
    expect(looked).toMatchObject({ gotGuide: false, used: 0, lastStep: 'map.places_shown', lastScreen: 'map' });
  });

  it('have stopped after a week without them, unless they pay', async () => {
    const found = await people(90);
    expect(found.filter((p) => hasStopped(p)).map((p) => p.id)).toEqual(['two-days', 'one-place', 'looked', 'long-ago']);
    expect(quietFor(found[1]!)).toBe(9);
  });

  it('are not said to be back because an alert reached their phone', async () => {
    await add('alerted', 20, [...firstPlace, ['walk.alerted', 9 * DAY, { day: 9, screen: null }]]);
    expect((await people(30)).find((p) => p.id === 'alerted')).toMatchObject({ days: 0, lastAt: 47, lastStep: 'place.guide_shown' });
    await pool().query(`delete from journeys where id = 'alerted'`);
  });
});

describe('funnels', () => {
  const ids = async (days: number) => (await people(days)).map((p) => p.id);

  it('count how many got to each stage of the trial, and how long that took', async () => {
    const [trial] = await countFunnels([TRIAL], await ids(90));
    expect(trial!.stages.map((s) => [s.label, s.people])).toEqual([
      ['Tapped Get started', 6], ['Finished setup', 6], ['Saw places on the map', 6], ['Opened a place, or asked the planner', 5],
      ['Free day 1', 5], ['Free day 2', 2], ['Free day 3', 1], ['Free day 4', 1], ['Free day 5', 1],
      ['Came back when the free days were over', 1], ['Saw World Guide Plus', 1], ['Subscribed after that', 1],
    ]);
    expect(trial!.stages[0]).toMatchObject({ after: null, at: 5 });
    expect(trial!.stages[3]).toMatchObject({ after: 10, at: 44 });
    // One day and five seconds for one of them, a day less 47 seconds for the other.
    expect(trial!.stages[5]).toMatchObject({ at: DAY + 6, after: DAY + 6 - 47 });
    expect(trial!.stages[11]).toMatchObject({ after: 55, at: 5 * DAY + 60 });
  });

  it('know how far each person got', async () => {
    expect(await trialStages(await ids(90))).toEqual({ fresh: 5, 'two-days': 6, 'one-place': 5, looked: 3, 'all-the-way': 12, 'long-ago': 5 });
  });

  it('count a step only after the one before it', async () => {
    const def = [{ id: 'x', label: 'x', stages: [{ label: 'a', any: ['search.submitted'] }, { label: 'b', any: ['place.opened'] }] }];
    // They had opened a place before they searched, and none after that.
    expect((await countFunnels(def, ['fresh']))[0]!.stages.map((s) => s.people)).toEqual([1, 0]);
    expect((await countFunnels(def, ['looked']))[0]!.stages).toEqual([{ label: 'a', people: 0, after: null, at: null }, { label: 'b', people: 0, after: null, at: null }]);
  });

  it('tell a step’s details apart', async () => {
    const at = async (...any: string[]) => (await countFunnels([{ id: 'x', label: 'x', stages: [{ label: 'a', any }] }], ['two-days']))[0]!.stages[0]!.at;
    expect(await at('trial.day_started 2')).toBe(DAY + 12);
    expect(await at('trial.day_started 3')).toBeNull();
    expect(await at('trial.day_started 3', 'favorite.added')).toBe(DAY + 30);
    expect(await at('trial.day_started')).toBe(DAY + 12);
  });

  it('take in two free days that came at once', async () => {
    await add('jumped', 9, [...firstPlace, ['tab.tapped saved', 2 * DAY, { used: 3, visit: 2, day: 2 }]]);
    const [trial] = await countFunnels([TRIAL], ['jumped']);
    expect(trial!.stages.slice(4, 8).map((s) => s.people)).toEqual([1, 1, 1, 0]);
    await pool().query(`delete from journeys where id = 'jumped'`);
  });

  it('know the shortcuts past a step', async () => {
    const reached = async (funnel: string, taken: Taken[]) => {
      await add('shortcut', 9, [...start, ...taken]);
      const [found] = await countFunnels(FUNNELS.filter((f) => f.id === funnel), ['shortcut']);
      await pool().query(`delete from journeys where id = 'shortcut'`);
      return found!.stages.map((s) => s.people).join('');
    };
    expect(await reached('listen', [['map.pin_tapped', 50], ['listen.tapped', 55], ['listen.heard', 58]])).toBe('1110000'); // on the place's card on the map
    expect(await reached('search', [['tab.tapped search', 50], ['search.typed', 55], ['search.suggestion_picked', 58], ['search.city_picked', 59]])).toBe('11110');
    expect(await reached('discover', [['search.city_picked', 59], ['place.opened interest', 70]])).toBe('110');
    expect(await reached('plan', [['list.plan_tapped', 60], ['plan.opened', 60], ['plan.asked', 60], ['plan.answered', 70]])).toBe('1110');
    expect(await reached('list', [['plan.saved', 80], ['list.created', 80], ['list.place_added', 80]])).toBe('11100');
    expect(await reached('walk', [['walk.on', 60]])).toBe('1100'); // with Siri: one step for two stages
    expect(await reached('walk', [['walk.opened', 60], ['walk.refused location_off', 65]])).toBe('1000');
  });

  it('come back empty for nobody', async () => {
    expect((await countFunnels(FUNNELS, [])).flatMap((f) => f.stages).every((s) => s.people === 0 && s.at === null)).toBe(true);
    expect(await countThings([])).toHaveLength(THINGS.length);
    expect(await countSteps([])).toEqual([]);
  });
});

describe('what people do', () => {
  it('says when they get to it, and whether those who did it on their first day came back', async () => {
    const things = await countThings((await people(90)).map((p) => p.id));
    const of = (label: string) => things.find((t) => t.label === label);
    expect(of('Got a guide')).toEqual({ label: 'Got a guide', people: 5, at: 47, firstDay: 5, cameBack: 2 });
    expect(of('Added a favorite')).toEqual({ label: 'Added a favorite', people: 1, at: DAY + 30, firstDay: 0, cameBack: 0 });
    expect(of('Signed up')).toMatchObject({ people: 0, at: null });
    expect(things.map((t) => t.label).slice(0, 4)).toEqual(['Got a guide', 'Listened to a guide', 'Searched for a place', 'Added a favorite']); // by time, and what nobody did last
  });

  it('has every step, with what it was about', async () => {
    const steps = await countSteps(['two-days', 'fresh', 'has-an-account']);
    const of = (step: string) => steps.find((s) => s.step === step);
    expect(of('place.opened')).toEqual({ step: 'place.opened', people: 2, times: 3, at: 44, details: [{ detail: 'card', people: 2 }] });
    expect(of('setup.finished')!.details).toEqual([{ detail: 'not_now', people: 3 }]);
    expect(steps[0]!.people).toBe(3);
  });

  it('shows one person step by step', async () => {
    const one = await journey('one-place');
    expect(one).toMatchObject({ began: 'new', startedOn: day(12), release: '2.3' });
    expect(one!.steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(one!.steps[7]).toEqual({ n: 8, at: 44, visit: 1, day: 0, used: 0, screen: 'map', step: 'place.opened', detail: 'card' });
    expect(await journey('nobody')).toBeNull();
  });
});

describe('where people stop', () => {
  it('counts for each stage who went no further: gone, perhaps still on their way, or subscribed', async () => {
    const { trial, others: left } = await funnelsPage(90);
    const at = Object.fromEntries(trial.map((s) => [s.label, [s.people, s.stopped, s.open, s.subscribed]]));
    expect(at['Saw places on the map']).toEqual([6, 1, 0, 0]);
    expect(at['Opened a place, or asked the planner']).toEqual([5, 0, 0, 0]); // whoever does that also starts a day
    expect(at['Free day 1']).toEqual([5, 2, 1, 0]);
    expect(at['Free day 2']).toEqual([2, 1, 0, 0]);
    expect(at['Subscribed after that']).toEqual([1, 0, 0, 0]);
    expect(left).toBe(4);
  });

  it('says of those who subscribed early that they subscribed, not that they stopped', async () => {
    await add('sold', 15, [...firstPlace, ['plus.shown', 70], ['plus.subscribe_tapped year', 80], ['plus.subscribed', 90]]);
    expect((await funnelsPage(90)).trial[4]).toMatchObject({ label: 'Free day 1', people: 6, stopped: 2, open: 1, subscribed: 1 });
    await query(`delete from journeys where id = 'sold'`);
  });

  it('tells how many were still there after some days, out of those who began that long ago', async () => {
    expect(howLongTheyStay(await people(90))).toEqual([
      { day: 1, of: 6, stayed: 2 }, { day: 2, of: 5, stayed: 1 }, { day: 3, of: 5, stayed: 1 }, { day: 5, of: 5, stayed: 1 }, { day: 7, of: 5, stayed: 0 }, { day: 14, of: 3, stayed: 0 }, { day: 30, of: 2, stayed: 0 },
    ]);
    expect(howLongTheyStay([])).toEqual([]);
  });

  it('finds the most common value and the one in the middle', () => {
    expect(mostCommon(['Map', 'Search', 'Map', 'Saved', 'Search', 'Map'], 2)).toEqual([{ value: 'Map', people: 3 }, { value: 'Search', people: 2 }]);
    expect([median([]), median([7]), median([9, 1, 5]), median([10, 2, 4, 1])]).toEqual([null, 7, 5, 3]);
  });
});

describe('the pages', () => {
  const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '’').replace(/\s+/g, ' ').replace(/ ([,.])/g, '$1');
  const page = async (range?: string, who?: string) => words(renderToStaticMarkup(await FunnelsPage({ searchParams: Promise.resolve({ range, who }) })));
  const visitor = async (id: string) => words(renderToStaticMarkup(await VisitorPage({ params: Promise.resolve({ id }) })));

  beforeAll(async () => {
    const admin = await one<{ id: string }>(`insert into admins (user_name, role, source) values ('viewer@contoso.example', 'viewer', 'scim') returning id`);
    await query(`insert into sessions (id_hash, admin_id, privacy_mode, expires_at) values ($1, $2, true, now() + interval '1 hour')`, [sha256('viewer'), admin!.id]);
    cookie.token = 'viewer';
  });

  it('say how far people got and where they stopped', async () => {
    const text = await page('90d');
    expect(text).toContain('4 people stopped along the way. The biggest loss is after “Free day 1”: 2 people.');
    expect(text).toContain('Got a guide 83% 5 of 6');
    expect(text).toContain('4 more had the app or an account before, and don’t count here');
    expect(text).toMatch(/Free day 2 2 33% 23 h 59 m later · 1 stopped here/);
    expect(text).toMatch(/Searched for a place 1 17% after 3 m 20 s/);
    expect(text).toMatch(/Signed up 0 0% nobody yet/);
    // A thing done by few says nothing about who comes back.
    expect(text).toMatch(/Got a guide 5 83% after 47 s · 40% came back/);
    expect(text).not.toMatch(/Listened to a guide 1 17% after 1 m 3 s ·/);
    // Everything there is to tap has its line, also what nobody has tapped.
    expect(text).toMatch(/Nobody did this in that time: .*Renamed a list/);
  });

  it('open on 30 days, and say so when nobody new came', async () => {
    expect(await page()).toContain('New people 4 ');
    await query(`update journeys set started_on = started_on - 10 where id = 'fresh'`);
    expect(await page('7d')).toContain('Nobody new in 7 days 4 people used it who had the app or an account before. See what they did');
    await query(`update journeys set started_on = started_on + 10 where id = 'fresh'`);
  });

  it('show what testers did too, but not as a trial', async () => {
    const text = await page('30d', 'before');
    expect(text).toContain('Had it before 4 and 4 new in that time');
    expect(text).toMatch(/Tapped or opened a place 3 100% 75% of all, after 40 s/);
    expect(text).toMatch(/· 9 steps Used it before Last: Got the guide/);
    expect(text).toMatch(/Had used free days Last: .*Had an account Last: /);
    expect(text).not.toContain('Through the free trial');
    expect(text).not.toContain('Where they stopped');

    const id = '1c6f9b63-4d2e-4a80-8b97-3e5d8fa02b41';
    await add(id, 3, [['app.opened', 0], ['tab.tapped saved', 4], ['list.opened own', 9, { screen: 'saved' }]], 'update');
    expect(await visitor(id)).toMatch(/Had the app before it took note of steps on .* Last screen Saved /);
    await query('delete from journeys where id = $1', [id]);
  });

  it('follow one visitor from step to step, and know no others', async () => {
    const id = '0b5e8a52-3c1d-4f7e-9a86-2d4c7e9f1a30';
    await add(id, 3, [...firstPlace, ['app.left', 100], ['app.opened', 2 * DAY, { visit: 2, day: 2, screen: 'map' }], ['search.submitted', 2 * DAY + 75, { screen: 'search' }]]);
    const text = await visitor(id);
    expect(text).toContain('Visitor 0B5E Opened the app for the first time on');
    expect(text).not.toContain(id);
    expect(text).toContain('Got as far as Free day 1');
    expect(text).toMatch(/0:40 Tapped a place on the map 0:44 Opened a place, from the map 0:47 Got the guide A place’s guide/);
    expect(text).toMatch(/Visit 2, day 3 2 days after the last · 1 m 15 s · 2 steps 0:00 Opened the app Map 1:15 Searched Search/);
    await query('delete from journeys where id = $1', [id]);
    await expect(visitor(id)).rejects.toThrow('404');
    await expect(visitor('two-days')).rejects.toThrow('404');
  });

  it('say why there is nothing yet', async () => {
    await query('delete from journeys');
    expect(await page()).toContain('The app sends what people do in it from version 2.3 on.');
    await query(`insert into sync_state (stream, last_run_at, last_error) values ('journeys', now(), $1)`, [NOT_DEPLOYED]);
    expect(await page()).toContain('The backend that is live now doesn’t take the steps in yet.');
  });
});

describe('words for steps', () => {
  it('has a name and an area for every step, and makes one up for those to come', () => {
    expect(STEPS.filter((s) => areaOf(s) === 'other' || !/^[a-z]{2,20}\.[a-z_]{2,40}$/.test(s))).toEqual([]); // the form the backend takes
    expect(new Set(STEPS.map(areaOf)).size).toBe(AREAS.length - 1);
    expect([areaOf('kiosk.button_pressed'), stepLabel('kiosk.button_pressed'), screenLabel('ticket_shop')]).toEqual(['other', 'Button pressed', 'Ticket shop']);
  });

  it('knows every step that a funnel asks for', () => {
    const asked = [TRIAL, ...FUNNELS].flatMap((f) => f.stages.flatMap((s) => s.any ?? [])).concat(THINGS.flatMap((t) => t.any));
    expect(asked.map((a) => a.split(' ')[0]!).filter((s) => !STEPS.includes(s))).toEqual([]);
  });

  it('says what a detail means after its step', () => {
    expect([
      detailLabel('listen.reached', '50'), detailLabel('listen.speed_changed', '150'), detailLabel('search.found', '1'), detailLabel('trial.day_started', '3'),
      detailLabel('place.opened', 'card'), detailLabel('map.filter_on', 'sightseeing'), detailLabel('event.kind_picked', 'live_music'), detailLabel('kiosk.sold', '1200'),
    ]).toEqual(['half', '1.5×', '1 place', 'day 3', 'from the map', 'sights', 'live music', '1,200']);
  });

  it('writes times the way people say them', () => {
    expect([0, 8.4, 59.6, 130, 3599.7, 11_100, 86_399, 86_400, 180_000, 14 * DAY, null].map(timeSpan)).toEqual(['0 s', '8 s', '1 m', '2 m 10 s', '1 h', '3 h 5 m', '1 day', '1 day', '2.1 days', '14 days', '—']);
  });
});
