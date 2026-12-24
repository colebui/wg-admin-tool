import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, pool } from '@/lib/db';
import {
  alertDays, alertTotals, categoryLabel, clock, dayIn, heatOf, hotPlaces, jobStatus, localEvents, nextDate, occurs, sureness, upcoming, type AlertDayRow, type LocalEvent,
} from '@/lib/discover';
import { windows } from '@/lib/spend';
import { insertJobRuns, upsertAlertDays, upsertHotPlaces, upsertLocalEvents } from '@/lib/worldguide';

const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

describe('the hot meter', () => {
  it('uses the same words and thresholds as the app', () => {
    expect([100, 80, 79.9, 60, 40, 39.9].map((s) => heatOf(s)?.label ?? null)).toEqual(['Red hot', 'Red hot', 'Hot', 'Hot', 'Warming up', null]);
  });
  it('takes the backend’s word over the score, and falls back to the score for a level it doesn’t know', () => {
    expect(heatOf(95, 'warming_up')?.label).toBe('Warming up');
    expect(heatOf(70, 'a_new_level')?.label).toBe('Hot');
    expect(heatOf(95, 'none')).toBeNull(); // known, but kept off the meter
  });
  it('names categories it has never seen', () => {
    expect([categoryLabel('live_music'), categoryLabel('dj')]).toEqual(['Live music', 'DJ']);
  });
});

describe('when events are next on', () => {
  // A Thursday evening in New York, and already Friday morning in Tokyo.
  const now = new Date('2026-12-24T23:30:00Z');
  const event = (id: string, recurrence: Partial<LocalEvent['recurrence']>, time_zone: string | null = 'America/New_York') =>
    ({ id, title: id, place_name: 'The Copper Heron', time_zone, recurrence: { startTime: null, endTime: null, ...recurrence } }) as LocalEvent;
  const thursdays = { kind: 'weekly', weekday: 4 } as const;

  it('counts days where the event is, not where the server is', () => {
    expect(nextDate(event('karaoke', thursdays), now)).toBe('2026-12-24');
    expect(nextDate(event('karaoke', thursdays, 'Asia/Tokyo'), now)).toBe('2026-12-31');
    expect(dayIn('Mars/Olympus', now)).toBe('2026-12-24'); // unknown zone: UTC
  });
  it('drops one-off events once they are over', () => {
    expect(nextDate(event('x', { kind: 'once', date: '2026-12-24' }), now)).toBe('2026-12-24');
    expect(nextDate(event('x', { kind: 'once', date: '2026-12-23' }), now)).toBeNull();
  });
  it('keeps an exhibition until its last day, on the days it is open', () => {
    const show = event('show', { kind: 'once', date: '2026-11-27', lastDate: '2027-01-03', weekdays: [0, 5, 6] });
    const next = (day: string) => nextDate(show, new Date(`${day}T18:00:00Z`));
    expect(['2026-11-02', '2026-12-24', '2026-12-26', '2026-12-28', '2027-01-03', '2027-01-04'].map(next))
      .toEqual(['2026-11-27', '2026-12-25', '2026-12-26', '2027-01-01', '2027-01-03', null]);
    // Its last week has no open day left.
    expect(nextDate(event('x', { kind: 'once', date: '2026-12-01', lastDate: '2026-12-25', weekdays: [3] }), now)).toBeNull();
  });
  it('says when it is on', () => {
    const run = (weekdays?: number[]) => occurs(event('x', { kind: 'once', date: '2026-11-27', lastDate: '2027-01-03', ...(weekdays && { weekdays }) }), now);
    expect([occurs(event('x', thursdays), now), occurs(event('x', { kind: 'once', date: '2026-12-31' }), now)]).toEqual(['Every Thursday', 'Dec 31']);
    expect([run(), run([0, 2, 3, 4, 5, 6]), run([0, 5, 6]), run([1, 3]), run([0, 3, 5])])
      .toEqual(['Until Jan 3', 'Until Jan 3, open Tue to Sun', 'Until Jan 3, open Fri to Sun', 'Until Jan 3, open Mon and Wed', 'Until Jan 3, open Wed, Fri and Sun']);
    // It says when it begins for as long as it hasn't, where it is: the 25th has begun in Tokyo only.
    const soon = { kind: 'once', date: '2026-12-25', lastDate: '2027-02-20', weekdays: [6] } satisfies Partial<LocalEvent['recurrence']>;
    expect([occurs(event('x', soon), now), occurs(event('x', soon, 'Asia/Tokyo'), now)]).toEqual(['Dec 25 to Feb 20, open Sat', 'Until Feb 20, open Sat']);
  });
  it('groups the coming week by day, in order of start, and puts the rest last', () => {
    const days = upcoming([
      event('new year', { kind: 'once', date: '2027-01-10' }), event('over', { kind: 'once', date: '2026-12-01' }),
      event('a market, until January', { kind: 'once', date: '2026-11-27', lastDate: '2027-01-03', startTime: '10:00' }),
      event('late', { ...thursdays, startTime: '22:00' }), event('no time', thursdays), event('early', { ...thursdays, startTime: '19:00' }),
      event('sunday', { kind: 'weekly', weekday: 0 }),
    ], now);
    // What is there for weeks doesn't push tonight's karaoke down.
    expect(days.map((d) => [d.day, d.events.map((e) => e.id)])).toEqual([
      ['today', ['early', 'late', 'no time', 'a market, until January']], ['2026-12-27', ['sunday']], ['later', ['new year']],
    ]);
  });
  it('calls a day today, tomorrow or later by the calendar where the event is', () => {
    const fridays = { kind: 'weekly', weekday: 5 } as const;
    const days = upcoming([
      event('jazz', fridays), event('ramen', fridays, 'Asia/Tokyo'), event('karaoke', thursdays), // Friday has begun in Tokyo only
      event('six days', { kind: 'once', date: '2026-12-31' }, 'Asia/Tokyo'), event('a week', { kind: 'once', date: '2026-12-31' }),
    ], now);
    expect(days.map((d) => [d.day, d.events.map((e) => `${e.id} ${e.date}`)])).toEqual([
      ['today', ['karaoke 2026-12-24', 'ramen 2026-12-25']], ['tomorrow', ['jazz 2026-12-25']], ['2026-12-31', ['six days 2026-12-31']], ['later', ['a week 2026-12-31']],
    ]);
  });
  it('writes times and certainty in words', () => {
    expect(['00:05', '12:00', '21:00', null].map(clock)).toEqual(['12:05 AM', '12:00 PM', '9:00 PM', null]);
    expect([0.9, 0.65, 0.3, null].map((c) => sureness(c).label)).toEqual(['Confirmed', 'Likely', 'Unsure', 'Not rated']);
  });
});

describe('Discover queries', () => {
  beforeAll(resetDb);
  afterAll(closePool);

  it('hides what has run out, like the app does', async () => {
    const place = (id: string, expiresAt: string | null) => ({ id, name: id, score: 70, level: 'hot', computedAt: ago(1), expiresAt });
    await upsertHotPlaces(pool(), [place('gone', ago(1)), place('here', ago(-1)), place('forever', null)] as never);
    await upsertHotPlaces(pool(), [{ ...place('here', ago(-1)), score: 60, computedAt: ago(25) }] as never);
    const places = await hotPlaces();
    expect(places.map((p) => p.id).sort()).toEqual(['forever', 'here']);
    expect(places.find((p) => p.id === 'here')!.history.map((h) => h.score)).toEqual([60, 70]); // oldest first

    const event = (id: string, expiresAt: string | null) => ({ id, placeName: id, title: id, recurrence: { kind: 'weekly', weekday: 1 }, expiresAt });
    await upsertLocalEvents(pool(), [event('gone', ago(1)), event('here', null)] as never);
    expect((await localEvents()).map((e) => e.id)).toEqual(['here']);
  });

  it('tells a broken job from one that waits for tomorrow’s budget', async () => {
    const run = (id: string, job: string, hours: number, error: string | null = null) => ({ id, job, occurredAt: ago(hours), durationMs: 1000, ok: !error, costUsd: 0.1, error });
    await insertJobRuns(pool(), [
      run('1', 'events', 30), run('2', 'events', 2, 'The daily search budget is used up'),
      run('3', 'articles', 30), run('4', 'articles', 3, 'timed out'),
      run('5', 'area', 30, 'timed out'), run('6', 'area', 4),
      // The minute before the 30 days that every other figure covers.
      { ...run('7', 'area', 0, 'timed out'), occurredAt: new Date(windows(30).start.getTime() - 60_000).toISOString() },
    ] as never);
    expect((await jobStatus()).map((j) => [j.job, j.state, j.runs, j.failed])).toEqual([['events', 'waiting', 2, 0], ['articles', 'failed', 2, 1], ['area', 'ok', 2, 1]]);
    expect((await jobStatus())[0]!.cost).toBeCloseTo(0.2);
  });

  it('fills in days without walking alerts, and averages only over days with someone on', async () => {
    const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
    await upsertAlertDays(pool(), [{ day, usersOn: 4, sessions: 5, minutesOn: 200, muted: 1, sent: { favorite: 3, hot: 2 }, opened: { favorite: 1 }, ended: { user: 5 }, settings: { distance: { near: 4 } } }] as never);
    const rows = await alertDays(7);
    expect(rows).toHaveLength(7);
    expect(rows.map((r) => r.users_on)).toEqual([0, 0, 0, 0, 4, 0, 0]);
    expect(alertTotals(rows)).toMatchObject({ sentTotal: 5, openedTotal: 1, daysOn: 1, phoneDays: 4, phonesPerDay: 4, minutes: 200, settings: { distance: { near: 4 } } });
    expect(alertTotals([] as AlertDayRow[])).toMatchObject({ sentTotal: 0, phonesPerDay: 0 });
  });
});
