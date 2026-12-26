import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDb } from './helpers';
import { resetTrial, setTokenLimit } from '@/app/actions';
import { listAudit } from '@/lib/audit';
import { closePool, one, pool, query } from '@/lib/db';
import { sha256 } from '@/lib/crypto';
import { maskDetails } from '@/lib/mask';
import { setSetting } from '@/lib/settings';
import { otherAccounts, topUsers } from '@/lib/spend';
import { monthName, startsOver, thisMonth, tokenMonths, tokenPeople, tokensByAction, tokensByDay, tokensOf, tokenState, tokenSystem, tokenTotals } from '@/lib/token-use';
import { insertAppAudit, replaceTokenPrices, STREAMS, syncWorldGuide, upsertTokenMonths, upsertUsers, WorldGuideApi, type ApiTokenMonth, type ApiTokenPrice } from '@/lib/worldguide';
import { keepWithinLimits, LIMIT, RAISED } from '../scripts/token-gen';
import { generateUsage, rng } from '../scripts/usage-gen';

const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} })); // needs a request
vi.mock('@/components/KeepFresh', () => ({ KeepFresh: () => null })); // needs a browser

const saved = { ...process.env };
beforeEach(resetDb);
afterEach(() => {
  process.env = { ...saved };
  cookie.token = undefined;
  vi.unstubAllGlobals();
});
afterAll(closePool);

const PRICES: ApiTokenPrice[] = [
  { action: 'guide', label: 'New guide', tokens: 17, usd: 0.17, basis: 'Text, voice and Google.' },
  { action: 'area_search', label: 'Hot places and events', tokens: 170, usd: 1.7 },
];
const PRICE_LIST = { version: '1', usdPerToken: 0.01, limit: { tokens: 2000, usd: 20 }, actions: PRICES };
const live = () => replaceTokenPrices(pool(), PRICES, PRICE_LIST);

const month = (uid: string, used: number, patch: Partial<ApiTokenMonth> = {}): ApiTokenMonth => ({ uid, month: '2026-11', used, limit: 2000, ...patch });
const system = { actorType: 'system', actorName: 'test' } as const;

describe('tokens', () => {
  it('are not live until the backend has a price list', async () => {
    expect(await tokenSystem()).toBeNull();
    expect(await tokensOf('u1')).toBeNull();
    expect(await tokenMonths()).toEqual([thisMonth()]);
    expect(await tokenTotals(thisMonth())).toEqual({ people: 0, used: 0, cost: 0, savedCost: 0, saved: 0, reached: 0, near: 0 });
    await live();
    expect(await tokenSystem()).toEqual({
      system: { version: '1', usdPerToken: 0.01, tokens: 2000, usd: 20 },
      prices: [{ action: 'guide', label: 'New guide', tokens: 17, usd: 0.17, basis: 'Text, voice and Google.' }, { action: 'area_search', label: 'Hot places and events', tokens: 170, usd: 1.7, basis: null }],
    });
  });

  it('add up for everyone and for one person, new answers apart from saved ones', async () => {
    await live();
    await upsertUsers(pool(), [{ uid: 'u1', email: 'one@x.example', displayName: 'One' }, { uid: 'u2', isAnonymous: true }]);
    await upsertTokenMonths(pool(), [
      month('u1', 2000, {
        costUsd: 18, savedUsd: 5.1, days: { '2026-11-03': 170, '2026-11-20': 1830 },
        actions: { area_search: { new: 1, saved: 2, tokens: 170, costUsd: 1.5, savedUsd: 3.4 }, guide: { new: 100, saved: 10, tokens: 1700, costUsd: 16, savedUsd: 1.7 }, night_walk: { new: 13, saved: 0, tokens: 130, costUsd: 0.5, savedUsd: 0 } },
      }),
      month('u2', 1700, { costUsd: 15, savedUsd: 0.17, days: { '2026-11-20': 1700 }, actions: { guide: { new: 100, saved: 1, tokens: 1700, costUsd: 15, savedUsd: 0.17 } } }),
      month('u3', 0, { limit: 4000 }), // got a higher limit, and hasn't used anything
      month('u1', 40, { month: '2026-10' }),
    ]);
    expect(await tokenTotals('2026-11')).toEqual({ people: 2, used: 3700, cost: 33, savedCost: 5.27, saved: 13, reached: 1, near: 1 });
    // In the order of the price list. One that isn't on it yet shows as well.
    expect(await tokensByAction('2026-11')).toEqual([
      { action: 'guide', label: 'New guide', new: 200, saved: 11, tokens: 3400, cost: 31, savedCost: expect.closeTo(1.87, 6) },
      { action: 'area_search', label: 'Hot places and events', new: 1, saved: 2, tokens: 170, cost: 1.5, savedCost: 3.4 },
      { action: 'night_walk', label: 'Night walk', new: 13, saved: 0, tokens: 130, cost: 0.5, savedCost: 0 },
    ]);
    expect((await tokensByAction('2026-11', 'u2')).map((a) => [a.action, a.new, a.saved])).toEqual([['guide', 100, 1]]);
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.email, p.is_anonymous, p.used, p.limit, p.cost, p.new, p.saved])).toEqual([
      ['u1', 'one@x.example', false, 2000, 2000, 18, 114, 12], ['u2', null, true, 1700, 2000, 15, 100, 1], ['u3', null, true, 0, 4000, 0, 0, 0],
    ]);
    expect(await tokenMonths()).toEqual([...new Set([thisMonth(), '2026-11', '2026-10'])]);
  });

  it('are used up once the app had to refuse something, with a few of them left or not', async () => {
    const at = '2026-11-28T10:00:00.000Z';
    await upsertTokenMonths(pool(), [month('over', 2010), month('refused', 1990, { limitReachedAt: at }), month('near', 1985), month('fine', 1599)]);
    expect(await tokenTotals('2026-11')).toMatchObject({ people: 4, reached: 2, near: 1 });
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, tokenState(p), p.reachedAt?.toISOString()])).toEqual([
      ['over', 'reached', undefined], ['refused', 'reached', at], ['near', 'near', undefined], ['fine', 'fine', undefined],
    ]);
  });

  it('have one point per day, up to today', async () => {
    await upsertTokenMonths(pool(), [month('u1', 187, { days: { '2026-11-01': 170, '2026-11-30': 17 } }), month('u2', 17, { days: { '2026-11-30': 17 } })]);
    const days = await tokensByDay('2026-11', undefined, new Date('2026-12-05T10:00:00Z'));
    expect([days.length, days[0], days.at(-1)]).toEqual([30, { day: '2026-11-01', tokens: 170 }, { day: '2026-11-30', tokens: 34 }]);
    expect((await tokensByDay('2026-11', 'u2', new Date('2026-12-05T10:00:00Z'))).at(-1)!.tokens).toBe(17);
    expect((await tokensByDay('2026-11', undefined, new Date('2026-11-04T23:59:00Z'))).map((d) => d.tokens)).toEqual([170, 0, 0, 0]);
    // February ends sooner, and December in the next year.
    expect((await tokensByDay('2027-02', undefined, new Date('2027-05-01T00:00:00Z'))).at(-1)!.day).toBe('2027-02-28');
    expect([startsOver('2026-12').toISOString(), monthName('2026-12'), monthName('2026-12', 'short')]).toEqual(['2027-01-01T00:00:00.000Z', 'December 2026', 'Dec']);
  });

  it('of someone who has used none this month still say what their limit is', async () => {
    await live();
    const now = new Date('2026-12-02T00:00:00Z');
    await upsertTokenMonths(pool(), [month('raised', 900, { limit: 4000, costUsd: 8 }), month('busy', 2010, { month: '2026-12', limitReachedAt: '2026-12-01T09:00:00Z', costUsd: 19, savedUsd: 2 })]);
    expect(await tokensOf('raised', now)).toEqual({ used: 0, limit: 4000, cost: 0, savedCost: 0, reachedAt: null });
    expect(await tokensOf('nobody', now)).toMatchObject({ used: 0, limit: 2000 });
    expect(await tokensOf('busy', now)).toMatchObject({ used: 2010, limit: 2000, cost: 19, savedCost: 2, reachedAt: new Date('2026-12-01T09:00:00Z') });
  });

  it('show next to what people spend', async () => {
    await upsertUsers(pool(), [{ uid: 'u1', displayName: 'One' }, { uid: 'u2', displayName: 'Two' }]);
    const reached = new Date();
    await upsertTokenMonths(pool(), [month('u1', 1990, { month: thisMonth(), limitReachedAt: reached.toISOString() }), month('u2', 30)]);
    const rows = await topUsers(30);
    expect(rows.map((u) => [u.uid, u.tokens, u.token_limit, u.token_reached_at]).sort()).toEqual([['u1', 1990, 2000, reached], ['u2', null, null, null]]);
  });

  it('are stored however the backend words them', async () => {
    const odd = { ...month('u1', -5), limit: 2000.5, costUsd: 'x', days: { '2026-11-31': 5, '2026-10-01': 6, '2026-11-02': 7 }, actions: { guide: { new: 2.7, saved: null, tokens: 17.5, costUsd: '1' }, empty: null } } as unknown as ApiTokenMonth;
    expect(await upsertTokenMonths(pool(), [odd, month('', 5), month('u2', 5, { month: '2026-13' }), { ...month('u3', 5), limit: null as never }])).toBe(1);
    expect(await query('select uid, used::float8 as used, token_limit::float8 as lim, cost_usd::float8 as cost, days, actions from token_months')).toEqual([{
      uid: 'u1', used: 0, lim: 2000.5, cost: 0, days: { '2026-11-02': 7 },
      actions: { guide: { new: 3, saved: 0, tokens: 17.5, costUsd: 0, savedUsd: 0 }, empty: { new: 0, saved: 0, tokens: 0, costUsd: 0, savedUsd: 0 } },
    }]);
  });
});

describe('several accounts of one person', () => {
  const guides = (n: number, saved = 0) => ({ guide: { new: n, saved, tokens: n * 17, costUsd: n * 0.16, savedUsd: saved * 0.17 } });
  beforeEach(async () => {
    await live();
    // Someone who was a guest first, and has made one more account since. Noor has nothing to do with them.
    await upsertUsers(pool(), [
      { uid: 'guest', isAnonymous: true, person: 'maya' }, { uid: 'named', displayName: 'Maya', person: 'maya' }, { uid: 'third', isAnonymous: true, person: 'maya' }, { uid: 'noor', displayName: 'Noor' },
    ]);
    await upsertTokenMonths(pool(), [
      month('guest', 1190, { costUsd: 11, savedUsd: 0.34, days: { '2026-11-03': 1190 }, actions: guides(70, 2), updatedAt: '2026-11-03T10:00:00Z', limit: 3000 }),
      month('named', 510, { costUsd: 5, days: { '2026-11-03': 340, '2026-11-20': 170 }, actions: guides(30), updatedAt: '2026-11-20T10:00:00Z' }),
      month('noor', 1360, { costUsd: 12, days: { '2026-11-20': 1360 }, actions: guides(80) }),
    ]);
  });

  it('count as one, under the name they have, and with the limit that was written last', async () => {
    expect(await tokenTotals('2026-11')).toEqual({ people: 2, used: 3060, cost: 28, savedCost: 0.34, saved: 2, reached: 0, near: 1 });
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.display_name, p.accounts, p.used, p.limit, p.cost, p.new, p.saved])).toEqual([['named', 'Maya', 2, 1700, 2000, 16, 100, 2], ['noor', 'Noor', 1, 1360, 2000, 12, 80, 0]]);
    // The one that hasn't been used either.
    for (const uid of ['guest', 'named', 'third']) {
      expect(await tokensOf(uid, new Date('2026-11-25T00:00:00Z')), uid).toMatchObject({ used: 1700, limit: 2000, cost: 16, savedCost: 0.34, reachedAt: null });
      expect((await tokensByAction('2026-11', uid)).map((a) => [a.new, a.saved]), uid).toEqual([[100, 2]]);
      expect((await tokensByDay('2026-11', uid)).filter((d) => d.tokens), uid).toEqual([{ day: '2026-11-03', tokens: 1530 }, { day: '2026-11-20', tokens: 170 }]);
    }
    expect((await tokensByAction('2026-11')).map((a) => a.new)).toEqual([180]);
    expect((await otherAccounts('named')).map((o) => o.uid)).toEqual(['guest', 'third']);
    expect(await otherAccounts('noor')).toEqual([]);
  });

  it('are at their limit once any of them was refused something, wherever that shows', async () => {
    const at = new Date();
    await upsertTokenMonths(pool(), [month('guest', 1995, { month: thisMonth(), limitReachedAt: at.toISOString() }), month('named', 0, { month: thisMonth() }), month('noor', 5, { month: thisMonth() })]);
    expect(await tokenTotals(thisMonth())).toMatchObject({ people: 2, reached: 1, near: 0 });
    expect((await topUsers(30)).map((u) => [u.uid, u.tokens, u.token_reached_at]).sort()).toEqual([['guest', 1995, at], ['named', 1995, at], ['noor', 5, null], ['third', 1995, at]]);
  });

  it('no longer count once they are deleted', async () => {
    await insertAppAudit(pool(), [{ id: 'd1', occurredAt: new Date().toISOString(), action: 'account.delete', targetUid: 'guest', actor: { type: 'user', id: 'guest' }, source: 'app', details: {} }]);
    expect((await otherAccounts('named')).map((o) => o.uid)).toEqual(['third']);
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.accounts, p.used])).toEqual([['noor', 1, 1360], ['named', 1, 510]]);
  });
});

/** A backend that has tokens. It sends them two at a time, and goes on after the key of the last row, month first. */
function backend(months: ApiTokenMonth[], prices: unknown = PRICE_LIST) {
  const asked: string[] = [];
  const state = { months, prices };
  const api = new WorldGuideApi('https://fn.example/adminApi', 'k', (async (input: string | URL) => {
    const url = new URL(String(input));
    const path = url.pathname.replace('/adminApi', '');
    if (path === STREAMS.tokens.path) {
      const cursor = url.searchParams.get('cursor') ?? '';
      asked.push(cursor);
      const rows = state.months.map((m) => ({ key: `${m.month}_${m.uid}`, m })).sort((a, b) => (a.key < b.key ? -1 : 1)).filter((r) => r.key > cursor);
      return Response.json({ months: rows.slice(0, 2).map((r) => r.m), nextCursor: rows.length > 2 ? rows[1]!.key : null });
    }
    if (path === STREAMS.prices.path && state.prices) return Response.json(state.prices);
    const required = (['users', 'usage', 'audit'] as const).find((s) => STREAMS[s].path === path);
    return required ? Response.json({ [STREAMS[required].rows]: [], nextCursor: null }) : new Response('{}', { status: 404 });
  }) as typeof fetch);
  return { api, asked, state };
}

describe('tokens from the backend', () => {
  it('are read again from the month before, which may still have changed', async () => {
    const f = backend([month('u1', 10, { month: '2026-10' }), month('u1', 20), month('u2', 30), month('u1', 40, { month: '2026-12' })]);
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ tokens: 4, prices: 2 });
    expect(f.asked).toEqual(['', '2026-11_u1']);
    f.asked.length = 0;
    f.state.months = [month('u1', 999, { month: '2026-10' }), month('u1', 21), month('u2', 30), month('u1', 45, { month: '2026-12' }), month('u3', 1, { month: '2026-12' })];
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ tokens: 4 });
    expect(f.asked).toEqual(['2026-11', '2026-11_u2']);
    expect(await query('select month, uid, used::float8 as used from token_months order by month, uid')).toEqual([
      { month: '2026-10', uid: 'u1', used: 10 }, { month: '2026-11', uid: 'u1', used: 21 }, { month: '2026-11', uid: 'u2', used: 30 }, { month: '2026-12', uid: 'u1', used: 45 }, { month: '2026-12', uid: 'u3', used: 1 },
    ]);
  });

  it('keep the last price list when an answer has none, and wait for a backend that has tokens', async () => {
    const f = backend([]);
    await syncWorldGuide(f.api, system);
    f.state.prices = { ...PRICE_LIST, version: '2', limit: { tokens: 3000, usd: 30 }, actions: [PRICES[1], PRICES[1], { action: 'map_pins', tokens: 3 }] };
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ prices: 2 });
    const now = await tokenSystem();
    expect(now).toMatchObject({ system: { version: '2', tokens: 3000, usd: 30 }, prices: [{ action: 'area_search' }, { action: 'map_pins', label: 'map_pins', usd: 0, basis: null }] });
    f.state.prices = { message: 'try later' };
    expect((await syncWorldGuide(f.api, system)).error).toMatch(/token-prices sent no "actions" list/);
    expect(await tokenSystem()).toEqual(now);
    f.state.prices = null; // 404
    expect((await syncWorldGuide(f.api, system)).error).toBeUndefined();
    expect(await tokenSystem()).toEqual(now);
  });

  it('go with the account they belong to, whichever comes first', async () => {
    const deletion = (uid: string) => ({ id: `d-${uid}`, occurredAt: new Date().toISOString(), action: 'account.delete', targetUid: uid, actor: { type: 'user', id: uid }, source: 'app', details: {} });
    await upsertTokenMonths(pool(), [month('u1', 5), month('u2', 6)]);
    await insertAppAudit(pool(), [deletion('u1')]);
    expect(await query('select uid from token_months')).toEqual([{ uid: 'u2' }]);
    // The backend's last word about someone can still be on its way when the account is gone.
    await syncWorldGuide(backend([month('u1', 7), month('u2', 6)]).api, system);
    expect(await query('select uid from token_months')).toEqual([{ uid: 'u2' }]);
  });
});

describe('changing how much someone may use', () => {
  let asked: { url: string; body: Record<string, unknown> }[];
  let status: number;
  const signIn = async (role: string) => {
    const admin = await one<{ id: string }>(`insert into admins (user_name, email, role, source) values ($1, $1, $2, 'scim') returning id`, [`${role}@contoso.example`, role]);
    await query(`insert into sessions (id_hash, admin_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [sha256(role), admin!.id]);
    cookie.token = role;
    return admin!.id;
  };
  const send = (limit: string, fields: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ uid: 'u1', limit, ...fields })) form.set(name, value);
    return setTokenLimit({}, form);
  };
  const row = async () => (await query<{ used: number; lim: number; reached: Date | null }>(`select used::float8 as used, token_limit::float8 as lim, limit_reached_at as reached from token_months where uid = 'u1' and month = $1`, [thisMonth()]))[0] ?? null;

  beforeEach(async () => {
    await upsertUsers(pool(), [{ uid: 'u1', email: 'maya@letters.example', displayName: 'Maya' }]);
    await live();
    Object.assign(process.env, { WORLD_GUIDE_ADMIN_API_URL: 'https://fn.example/adminApi', WORLD_GUIDE_ADMIN_API_KEY: 'k' });
    [asked, status] = [[], 200];
    vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit) => {
      asked.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return status === 200 ? Response.json({ ok: true, limitUsd: 35, previousLimitUsd: 20 }) : new Response('no such user', { status });
    });
  });

  it('asks the backend, and shows it before the next sync', async () => {
    const id = await signIn('editor');
    await upsertTokenMonths(pool(), [month('u1', 2010, { month: thisMonth(), limitReachedAt: new Date().toISOString() })]);
    expect(await send('$35', { reason: 'Tests the app for us' })).toEqual({ ok: 'Limit set to $35 a month, 3,500 tokens' });
    expect(asked).toEqual([{ url: 'https://fn.example/adminApi/users/u1/token-limit', body: { actor: { id, email: 'editor@contoso.example' }, limitUsd: 35, reason: 'Tests the app for us' } }]);
    expect(await row()).toEqual({ used: 2010, lim: 3500, reached: null });
    const [entry] = await listAudit({ limit: 1 }, false);
    expect(entry).toMatchObject({ action: 'appuser.limit.update', target_id: 'u1', details: { from: 20, to: 35, reason: 'Tests the app for us', simulated: false } });
    // The reason can say who it is.
    for (const action of ['appuser.limit.update', 'tokens.limit']) expect(maskDetails(action, entry!.details, true)).toMatchObject({ from: 20, to: 35, reason: '***' });

    // A lower one than what is used up already stops them right away.
    expect(await send('12.50')).toEqual({ ok: 'Limit set to $12.5 a month, 1,250 tokens' });
    expect(await row()).toMatchObject({ lim: 1250, reached: null });
    expect(tokenState((await tokensOf('u1'))!)).toBe('reached');
  });

  it('changes it for all accounts of the same person, and so does a new trial', async () => {
    await upsertUsers(pool(), [{ uid: 'u1', displayName: 'Maya', person: 'maya', usedDays: ['2026-11-30'] }, { uid: 'guest', person: 'maya', usedDays: ['2026-11-30'] }, { uid: 'noor', usedDays: ['2026-11-30'] }]);
    await signIn('editor');
    await upsertTokenMonths(pool(), [month('guest', 2010, { month: thisMonth(), limitReachedAt: new Date().toISOString() }), month('noor', 5, { month: thisMonth() })]);
    expect(await send('30')).toEqual({ ok: 'Limit set to $30 a month, 3,000 tokens' });
    expect(asked).toHaveLength(1); // the backend knows whose accounts they are
    expect(await query('select uid, used::float8 as used, token_limit::float8 as lim, limit_reached_at as reached from token_months order by uid')).toEqual([
      { uid: 'guest', used: 2010, lim: 3000, reached: null }, { uid: 'noor', used: 5, lim: 2000, reached: null }, { uid: 'u1', used: 0, lim: 3000, reached: null },
    ]);
    const form = new FormData();
    form.set('uid', 'guest');
    vi.stubGlobal('fetch', async () => Response.json({ ok: true, previousUsedDays: ['2026-11-30'] }));
    expect(await resetTrial({}, form)).toEqual({ ok: 'Free trial reset (1 of 5 days were used)' });
    expect(await query('select uid, cardinality(used_days) as days from app_users order by uid')).toEqual([{ uid: 'guest', days: 0 }, { uid: 'noor', days: 1 }, { uid: 'u1', days: 0 }]);
  });

  it('gives back the usual limit, also when that is another one some day', async () => {
    await signIn('owner');
    await send('40');
    expect(await send('20')).toEqual({ ok: 'Back to the usual $20 a month' });
    expect(asked.map((a) => a.body.limitUsd)).toEqual([40, null]);
    expect(await row()).toMatchObject({ used: 0, lim: 2000 });
    expect((await listAudit({ limit: 1 }, false))[0]!.details).toMatchObject({ from: 40, to: 20 });
  });

  it('takes amounts, from people who may change something, for accounts that exist', async () => {
    await signIn('editor');
    for (const wrong of ['', 'lots', '-5', '1e3', '1000.01', '20.555']) expect(await send(wrong)).toEqual({ error: 'Enter an amount between $0 and $1,000.' });
    expect(await send('30', { uid: 'u9' })).toEqual({ error: 'User not found.' });
    await query(`update app_users set auth_deleted = true where uid = 'u1'`);
    expect(await send('30')).toEqual({ error: 'User not found.' });
    await query('update app_users set auth_deleted = false');
    await signIn('viewer');
    expect((await send('30')).error).toBeTruthy();
    expect([asked, await row()]).toEqual([[], null]);
  });

  it('changes nothing when the backend refuses, or has no tokens yet', async () => {
    await signIn('editor');
    status = 500;
    expect(await send('30')).toEqual({ error: 'World Guide backend refused the change. See the audit log for details.' });
    expect((await listAudit({ limit: 1 }, false))[0]).toMatchObject({ action: 'appuser.limit.update', outcome: 'failure', details: { error: 'World Guide API POST /users/{uid}/token-limit failed: 500 no such user' } });
    expect(await row()).toBeNull();
    await replaceTokenPrices(pool(), [], {});
    asked.length = 0;
    expect(await send('30')).toEqual({ error: 'The backend that is live now has no token limits yet. They come with its next deploy.' });
    expect(asked).toEqual([]);
  });

  it('works in the demo without a backend, and is written down there as the backend would', async () => {
    await signIn('editor');
    await setSetting('demo_data', true);
    expect(await send('30', { reason: 'For the video' })).toEqual({ ok: 'Limit set to $30 a month, 3,000 tokens' });
    expect([asked, await row()]).toMatchObject([[], { lim: 3000 }]);
    expect(await query('select action, target_uid, details from app_audit_events')).toEqual([{ action: 'tokens.limit', target_uid: 'u1', details: { limitUsd: 30, previousLimitUsd: 20, reason: 'For the video' } }]);
  });
});

describe('the demo’s own tokens', () => {
  it('let nobody go past their limit, and give whoever uses the app most a higher one', () => {
    const now = Date.parse('2026-12-26T20:00:00Z');
    const rand = rng(7);
    const users = Array.from({ length: 52 }, (_, i) => {
      const plus = i % 4 === 0;
      return { uid: `u${i}`, weight: rand() ** 2.2 * (plus ? 3 : 1), plan: plus ? 'subscriber' : 'free', joined: 1 + Math.floor(rand() * 119), premiumShare: plus ? 0.45 : 0.12 };
    });
    const rows = generateUsage(users, rand, { now });
    const before = rows.reduce((a, r) => a + r.cost, 0);
    // Three busy accounts belong to one person, who has one limit for all of them.
    const spentBy = (uid: string) => rows.reduce((a, r) => a + (r.uid === uid && r.provider !== 'google' ? r.cost : 0), 0);
    const accounts = users.map((u) => u.uid).sort((a, b) => spentBy(b) - spentBy(a)).slice(1, 4);
    const heaviest = keepWithinLimits(rows, users.filter((u) => !accounts.includes(u.uid)), now, [accounts]);
    expect(rows.reduce((a, r) => a + r.cost, 0)).toBeCloseTo(before, 6); // somebody else asked for it instead
    const spent = new Map<string, number>();
    for (const r of rows.filter((r) => r.provider !== 'google')) {
      const key = `${r.at.toISOString().slice(0, 7)} ${accounts.includes(r.uid) ? 'one person' : r.uid}`;
      spent.set(key, (spent.get(key) ?? 0) + r.cost);
    }
    for (const [key, cost] of spent) expect(cost, key).toBeLessThan((key.endsWith(` ${heaviest}`) && key >= '2026-12' ? RAISED.limit : LIMIT) / 100);
    expect(spent.get('2026-12 one person')).toBeGreaterThan(10);
    // The calls of one request stay with one person.
    const askers = new Map<string, Set<string>>();
    for (const r of rows) if (r.requestId) askers.set(r.requestId, (askers.get(r.requestId) ?? new Set()).add(r.uid));
    expect([...askers.values()].every((s) => s.size === 1)).toBe(true);
  });
});
