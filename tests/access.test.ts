import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDb } from './helpers';
import { renderToStaticMarkup } from 'react-dom/server';
import AdminsPage from '@/app/(console)/admins/page';
import { resetTrial, runSync, setEventHidden } from '@/app/actions';
import { listAudit } from '@/lib/audit';
import { closePool, one, pool, query } from '@/lib/db';
import { cachedFor } from '@/lib/cache';
import { sha256 } from '@/lib/crypto';
import { demoSignInOpen } from '@/lib/demo-login';
import { maskDetails, masker } from '@/lib/mask';
import { can, type Role } from '@/lib/rbac';
import { search } from '@/lib/search';
import { getSession, type Session } from '@/lib/session';
import { setSetting } from '@/lib/settings';
import { insertTraces, upsertHotPlaces, upsertLocalEvents, upsertUsers } from '@/lib/worldguide';

const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} })); // needs a request
vi.mock('@/components/KeepFresh', () => ({ KeepFresh: () => null })); // needs a browser

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  cookie.token = undefined;
});
afterAll(closePool);

describe('demo personas', () => {
  beforeEach(resetDb);

  it('are only offered on a database the demo seed filled, whatever DEMO_LOGIN says', async () => {
    process.env.DEMO_LOGIN = 'true';
    expect(await demoSignInOpen()).toBe(false);
    await setSetting('demo_data', true);
    expect(await demoSignInOpen()).toBe(true);
    process.env.DEMO_LOGIN = 'false';
    expect(await demoSignInOpen()).toBe(false);
  });

  it('lose an open session when the database turns out to hold real data', async () => {
    const signIn = async (source: string) => {
      const admin = await one<{ id: string }>('insert into admins (user_name, role, source) values ($1, $2, $3) returning id', [`${source}@demo.example`, 'owner', source]);
      await query(`insert into sessions (id_hash, admin_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [sha256(source), admin!.id]);
    };
    await setSetting('demo_data', true);
    await signIn('demo');
    await signIn('scim');
    const open = async (token: string) => {
      cookie.token = token;
      return Boolean(await getSession());
    };
    expect([await open('demo'), await open('scim'), await open('made-up')]).toEqual([true, true, false]);
    await setSetting('demo_data', null);
    expect([await open('demo'), await open('scim')]).toEqual([false, true]);
    expect(await query('select id_hash from sessions')).toEqual([{ id_hash: sha256('scim') }]);
  });

  it('are listed as people who can’t sign in, not as admins, next to real data', async () => {
    await query(`insert into admins (user_name, display_name, role, source) values ('a@demo.example', 'Avery Demo', 'owner', 'demo'), ('z@contoso.example', 'Zoe Real', 'owner', 'scim')`);
    await query(`insert into sessions (id_hash, admin_id, expires_at) select $1, id, now() + interval '1 hour' from admins where source = 'scim'`, [sha256('zoe')]);
    cookie.token = 'zoe';
    const page = async () => renderToStaticMarkup(await AdminsPage()).replace(/<[^>]+>/g, '|');
    await setSetting('demo_data', true);
    expect(await page()).not.toContain('Can’t sign in');
    expect(await page()).toContain('2 active');
    await setSetting('demo_data', null);
    expect(await page()).toContain('Can’t sign in');
    expect(await page()).toContain('1 active');
  });
});

describe('a backend that says no', () => {
  const uid = 'D8KirXquy3lH1ort28DIUBwLgXar';
  beforeAll(async () => {
    await resetDb();
    await upsertUsers(pool(), [{ uid, email: 'maya.chen@letters.example', displayName: 'Maya Chen' }]);
    const admin = await one<{ id: string }>(`insert into admins (user_name, role, source) values ('owner@demo.example', 'owner', 'scim') returning id`);
    await query(`insert into sessions (id_hash, admin_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [sha256('owner'), admin!.id]);
  });
  beforeEach(() => {
    cookie.token = 'owner';
    Object.assign(process.env, { WORLD_GUIDE_ADMIN_API_URL: 'https://fn.example/adminApi', WORLD_GUIDE_ADMIN_API_KEY: 'k' });
    vi.stubGlobal('fetch', async () => new Response(`no document at users/${uid}`, { status: 403 }));
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('leaves an entry about a refused reset that shows nobody in privacy mode', async () => {
    const form = new FormData();
    form.set('uid', uid);
    expect(await resetTrial({}, form)).toEqual({ error: 'World Guide backend refused the reset. See the audit log for details.' });
    const [entry] = await listAudit({ limit: 1 }, true);
    expect(entry).toMatchObject({ action: 'appuser.trial.reset', outcome: 'failure', target_id: uid, details: { error: `World Guide API POST /users/{uid}/reset-trial failed: 403 no document at users/${uid}` } });
    expect(maskDetails(entry!.action, entry!.details, true)).toEqual({ error: 'World Guide API POST /users/{uid}/reset-trial failed: 403 no document at users/***gXar' });
  });

  it('is quoted under “Sync now” without the people in it, since that stays on screen', async () => {
    expect(await runSync()).toEqual({ error: 'Sync failed: World Guide API GET /users failed: 403 no document at users/***gXar' });
  });
});

describe('hiding a show that is on three days a week', () => {
  let asked: string[];
  let refused: string | undefined;
  beforeEach(async () => {
    await resetDb();
    const admin = await one<{ id: string }>(`insert into admins (user_name, role, source) values ('ed@contoso.example', 'editor', 'scim') returning id`);
    await query(`insert into sessions (id_hash, admin_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [sha256('editor'), admin!.id]);
    const night = (id: string, weekday: number, startTime = '20:00') => ({ id, title: 'Open mic', placeId: 'ChIJ1', placeName: 'The Copper Heron', recurrence: { kind: 'weekly', weekday, startTime } });
    await upsertLocalEvents(pool(), [night('mon', 1), night('tue', 2), night('wed', 3), night('late', 1, '23:00')] as never);
    cookie.token = 'editor';
    Object.assign(process.env, { WORLD_GUIDE_ADMIN_API_URL: 'https://fn.example/adminApi', WORLD_GUIDE_ADMIN_API_KEY: 'k' });
    [asked, refused] = [[], undefined];
    vi.stubGlobal('fetch', async (url: string | URL) => {
      const id = String(url).split('/').at(-2)!;
      asked.push(id);
      return id === refused ? new Response('gone', { status: 404 }) : Response.json({ ok: true });
    });
  });
  afterEach(() => void vi.unstubAllGlobals());

  const send = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [name, value] of Object.entries(fields)) form.set(name, value);
    return setEventHidden({}, form);
  };
  const hidden = async () => (await query<{ id: string }>('select id from local_events where hidden order by id')).map((e) => e.id);

  it('takes one day out, or all of them, and brings them back', async () => {
    expect(await send({ id: 'tue', hidden: 'true', days: 'one' })).toEqual({ ok: '“Open mic” is hidden from the app' });
    expect([asked, await hidden()]).toEqual([['tue'], ['tue']]);
    // The two days that are left. Not the late show, which has the same name.
    await send({ id: 'mon', hidden: 'true', days: 'all', reason: 'closed on weekdays' });
    expect([[...asked].sort(), await hidden()]).toEqual([['mon', 'tue', 'wed'], ['mon', 'tue', 'wed']]);
    expect((await listAudit({ limit: 2 }, false)).map((e) => [e.action, e.outcome, e.details?.reason])).toEqual([['event.hide', 'success', 'closed on weekdays'], ['event.hide', 'success', 'closed on weekdays']]);
    expect(await send({ id: 'wed', hidden: 'false', days: 'all' })).toEqual({ ok: '“Open mic” is back in the app' });
    expect(await hidden()).toEqual([]);
  });

  it('says how far it got when the backend refuses one of them, and keeps the picked one for last', async () => {
    refused = 'mon';
    expect(await send({ id: 'mon', hidden: 'true', days: 'all' })).toEqual({ error: 'World Guide’s backend didn’t accept that for all days, only for 2 of 3. The audit log has the details.' });
    expect([asked.at(-1), await hidden()]).toEqual(['mon', ['tue', 'wed']]);
    expect((await listAudit({ limit: 3 }, false)).map((e) => [e.target_id, e.outcome])[0]).toEqual(['mon', 'failure']);
    expect(await send({ id: 'late', hidden: 'true' })).toEqual({ ok: '“Open mic” is hidden from the app' });
    refused = 'wed';
    expect(await send({ id: 'wed', hidden: 'false' })).toEqual({ error: 'World Guide’s backend didn’t accept that. The audit log has the details.' });
    expect(await send({ id: 'fri', hidden: 'true' })).toEqual({ error: 'That event is gone. It may have been replaced by the last sync.' });
  });
});

describe('search', () => {
  const as = (role: Role, privacy: boolean) => ({ role, privacy, can: (p: Parameters<Session['can']>[0]) => can(role, p), mask: masker(privacy) }) as Session;
  const titles = async (session: Session, q: string) => (await search(session, q)).map((g) => [g.title, ...g.hits.map((h) => h.title)]);

  beforeAll(async () => {
    await resetDb();
    await upsertUsers(pool(), [
      { uid: 'xK7wQ0001aBc', email: 'maya.chen@letters.example', displayName: 'Maya Chen', lastSignInAt: '2026-12-20T00:00:00Z' },
      { uid: 'uid-guest-0002', isAnonymous: true, lastSignInAt: '2026-12-19T00:00:00Z' },
    ]);
    await query(`insert into admins (user_name, display_name, role) values ('morgan@contoso.example', 'Morgan Mayfield', 'editor')`);
    const place = { score: 88, level: 'on_fire', city: 'Austin', computedAt: new Date().toISOString() };
    await upsertHotPlaces(pool(), [{ ...place, id: 'h1', name: 'The Copper Heron' }, { ...place, id: 'h2', name: 'Copper Gone', expiresAt: '2026-01-01T00:00:00Z' }] as never);
    const event = { placeName: 'The Copper Heron', city: 'Austin', category: 'live_music', recurrence: { kind: 'weekly', weekday: 4, startTime: '21:00' } };
    await upsertLocalEvents(pool(), [{ ...event, id: 'e1', title: 'Thursday karaoke' }, { ...event, id: 'e2', title: '100% vinyl', hidden: true }] as never);
    // On today, also when that is Christmas.
    const listedOn = [new Date().toISOString().slice(0, 10)];
    const nights = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ id: `n${weekday}`, title: 'Late-night trivia', placeName: 'The Night Owl', recurrence: { kind: 'weekly', weekday, startTime: '22:00', listedOn } }));
    await upsertLocalEvents(pool(), [...nights, { ...nights[0]!, id: 'x', title: 'Zither hour' }] as never);
    await insertTraces(pool(), [{ id: 'abcdef0123456789abcdef0123456789', occurredAt: '2026-12-20T00:00:00Z', name: 'POST /x', status: 'ok', durationMs: 5 }]);
  });

  it('can’t be used to find out who uses the app while masked', async () => {
    const masked = as('owner', true);
    for (const q of ['maya', 'maya.chen@letters.example', 'letters', 'morgan']) expect(await titles(masked, q)).toEqual([]);
    const [group] = await search(masked, 'xK7wQ');
    expect(group!.hits[0]).toMatchObject({ title: 'M*** C***', detail: 'ma***@***.example' });
    expect(await titles(as('owner', false), 'may')).toEqual([['App users', 'Maya Chen'], ['Admins', 'Morgan Mayfield']]);
  });

  it('finds places, events and requests, but nothing that has run out', async () => {
    const viewer = as('viewer', true);
    expect(await titles(viewer, 'copper')).toEqual([['Trending places', 'The Copper Heron'], ['Events', '100% vinyl', 'Thursday karaoke']]);
    expect(await titles(viewer, 'live music')).toEqual([['Events', '100% vinyl', 'Thursday karaoke']]);
    expect((await search(viewer, 'karaoke'))[0]!.hits[0]).toMatchObject({ detail: 'The Copper Heron, Austin · Every Thursday · 9:00 PM', href: '/discover?show=events#event-e1' });
    expect((await search(viewer, 'vinyl'))[0]!.hits[0]!.detail).toMatch(/hidden$/);
    // A show on every night is one result, and opens at the next one.
    expect((await search(viewer, 'owl'))[0]!.hits).toEqual([
      { id: `n${new Date().getUTCDay()}`, title: 'Late-night trivia', detail: 'The Night Owl · Every day · 10:00 PM', href: `/discover?show=events#event-n${new Date().getUTCDay()}` },
      expect.objectContaining({ title: 'Zither hour' }),
    ]);
    expect(await titles(viewer, 'ABCDEF01')).toEqual([['Requests', 'POST /x']]);
  });

  it('takes wildcards literally, and ignores one letter', async () => {
    const owner = as('owner', false);
    expect(await titles(owner, '%%')).toEqual([]);
    expect(await titles(owner, '__')).toEqual([]);
    expect(await titles(owner, '100%')).toEqual([['Events', '100% vinyl']]);
    expect(await titles(owner, ' m ')).toEqual([]);
  });

  it('only looks where the role may go', async () => {
    const nobody = { ...as('viewer', true), can: () => false } as Session;
    for (const q of ['copper', 'uid', 'abcdef01']) expect(await titles(nobody, q)).toEqual([]);
  });
});

describe('results kept in memory', () => {
  const hour = 3_600_000;

  it('are reused until the data changes or the hour does', async () => {
    let runs = 0;
    const load = async () => ++runs;
    expect(await cachedFor(1, 0)('k', load)).toBe(1);
    expect(await cachedFor(1, hour - 1)('k', load)).toBe(1);
    expect(await cachedFor(2, hour - 1)('k', load)).toBe(2); // new data
    expect(await cachedFor(2, hour)('k', load)).toBe(3); // "the last 30 days" moved
    expect(await cachedFor(2, hour)('other', load)).toBe(4);
  });
  it('are shared by requests that ask at the same time', async () => {
    const load = vi.fn(async () => 'x');
    const cached = cachedFor(10);
    await Promise.all([cached('same', load), cached('same', load), cached('same', load)]);
    expect(load).toHaveBeenCalledTimes(1);
  });
  it('never include a failure', async () => {
    const cached = cachedFor(20);
    await expect(cached('flaky', async () => { throw new Error('no database'); })).rejects.toThrow('no database');
    expect(await cached('flaky', async () => 'back')).toBe('back');
  });
});
