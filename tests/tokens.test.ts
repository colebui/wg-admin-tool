import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetDb } from './helpers';
import { resetTrial, setTokenLimit } from '@/app/actions';
import { listAudit } from '@/lib/audit';
import { closePool, one, pool, query } from '@/lib/db';
import { sha256 } from '@/lib/crypto';
import { maskDetails } from '@/lib/mask';
import { setSetting } from '@/lib/settings';
import type { Plan } from '@/lib/settings';
import { getAppUser, otherAccounts, topUsers } from '@/lib/spend';
import { monthName, monthOf, planUse, thisMonth, tokenMonths, tokenPeople, tokensByAction, tokensByDay, tokensLeft, tokenSystem, tokenTotals } from '@/lib/token-use';
import { insertAppAudit, replaceTokenPrices, STREAMS, syncWorldGuide, upsertTokenMonths, upsertUsers, WorldGuideApi, type ApiTokenMonth, type ApiTokenPrice, type ApiUser } from '@/lib/worldguide';
import { PLANS, RAISED, spendTokens } from '../scripts/token-gen';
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
  { action: 'venue_search', label: 'What’s on at one venue', tokens: 12, usd: 0.12 },
];
const PRICE_LIST = {
  version: '1', usdPerToken: 0.01, startTokens: 250, actions: PRICES, packs: [{ product: 'worldguide.tokens.500', name: '500 tokens', tokens: 500, usd: 6.99 }],
  plans: [{ plan: 'free', name: 'No plan', tokens: 50, usd: 0 }, { plan: 'plus', name: 'World Guide Plus', tokens: 400, usd: 4.99 }, { plan: 'pro', name: 'World Guide Pro', tokens: 800, usd: 9.99 }],
};
const live = () => replaceTokenPrices(pool(), PRICES, PRICE_LIST);

const month = (uid: string, used: number, patch: Partial<ApiTokenMonth> = {}): ApiTokenMonth => ({ uid, month: '2026-11', used, ...patch });
const RESETS = '2026-12-14T09:00:00.000Z';
/** What the backend says about where someone stands. */
const has = (plan: Plan, used: number, extra = 0, limit: number = PLANS[plan].tokens): Pick<ApiUser, 'tokens'> => ({ tokens: { plan, used, limit, extra, resetsAt: RESETS } });
const system = { actorType: 'system', actorName: 'test' } as const;

describe('tokens', () => {
  it('are not live until the backend has a price list', async () => {
    expect(await tokenSystem()).toBeNull();
    expect(await tokenMonths()).toEqual([thisMonth()]);
    expect(await tokenTotals(thisMonth())).toEqual({ people: 0, used: 0, cost: 0, savedCost: 0, saved: 0, ranOut: 0 });
    await upsertUsers(pool(), [{ uid: 'u1', plan: 'subscriber' }]); // as a backend without tokens says it
    expect(await getAppUser('u1')).toMatchObject({ plan: 'plus', tokens: null });
    await live();
    expect(await tokenSystem()).toEqual({
      system: {
        version: '1', usdPerToken: 0.01, startTokens: 250, packs: [{ name: '500 tokens', tokens: 500, usd: 6.99 }],
        plans: { free: { name: 'No plan', tokens: 50, usd: 0 }, plus: { name: 'World Guide Plus', tokens: 400, usd: 4.99 }, pro: { name: 'World Guide Pro', tokens: 800, usd: 9.99 } },
      },
      prices: [{ action: 'guide', label: 'New guide', tokens: 17, usd: 0.17, basis: 'Text, voice and Google.' }, { action: 'venue_search', label: 'What’s on at one venue', tokens: 12, usd: 0.12, basis: null }],
    });
  });

  it('add up for everyone and for one person, new answers apart from saved ones', async () => {
    await live();
    await upsertUsers(pool(), [{ uid: 'u1', email: 'one@x.example', displayName: 'One', ...has('pro', 100, 20) }, { uid: 'u2', isAnonymous: true }]);
    await upsertTokenMonths(pool(), [
      month('u1', 1842, {
        costUsd: 18, savedUsd: 5.1, days: { '2026-11-03': 17, '2026-11-20': 1813 },
        actions: { venue_search: { new: 1, saved: 2, tokens: 12, costUsd: 1.5, savedUsd: 3.4 }, guide: { new: 100, saved: 10, tokens: 1700, costUsd: 16, savedUsd: 1.7 }, night_walk: { new: 13, saved: 0, tokens: 130, costUsd: 0.5, savedUsd: 0 } },
      }),
      month('u2', 1700, { costUsd: 15, savedUsd: 0.17, days: { '2026-11-20': 1700 }, actions: { guide: { new: 100, saved: 1, tokens: 1700, costUsd: 15, savedUsd: 0.17 } } }),
      month('u3', 0), // looked at a saved guide, and that's it
      month('u1', 40, { month: '2026-10' }),
    ]);
    expect(await tokenTotals('2026-11')).toEqual({ people: 2, used: 3542, cost: 33, savedCost: 5.27, saved: 13, ranOut: 0 });
    // In the order of the price list. One that isn't on it yet shows as well.
    expect(await tokensByAction('2026-11')).toEqual([
      { action: 'guide', label: 'New guide', new: 200, saved: 11, tokens: 3400, cost: 31, savedCost: expect.closeTo(1.87, 6) },
      { action: 'venue_search', label: 'What’s on at one venue', new: 1, saved: 2, tokens: 12, cost: 1.5, savedCost: 3.4 },
      { action: 'night_walk', label: 'Night walk', new: 13, saved: 0, tokens: 130, cost: 0.5, savedCost: 0 },
    ]);
    expect((await tokensByAction('2026-11', 'u2')).map((a) => [a.action, a.new, a.saved])).toEqual([['guide', 100, 1]]);
    // With their plan and what they have left now, whichever month it is.
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.email, p.is_anonymous, p.used, p.cost, p.new, p.saved, p.plan, p.tokens && tokensLeft(p.tokens)])).toEqual([
      ['u1', 'one@x.example', false, 1842, 18, 114, 12, 'pro', 720], ['u2', null, true, 1700, 15, 100, 1, 'free', null], ['u3', null, true, 0, 0, 0, 0, null, null],
    ]);
    expect(await tokenMonths()).toEqual([...new Set([thisMonth(), '2026-11', '2026-10'])]);
  });

  it('are gone once too few are left for a new guide, of the month’s and the extra ones together', async () => {
    await live();
    await upsertUsers(pool(), [
      { uid: 'fine', ...has('plus', 319) }, { uid: 'few', ...has('plus', 320) }, { uid: 'out', ...has('plus', 384) }, { uid: 'over', ...has('pro', 830) }, { uid: 'bought', ...has('pro', 830, 500) }, { uid: 'new', ...has('free', 50, 250) }, { uid: 'last', ...has('free', 33) },
    ]);
    const states = Object.fromEntries((await topUsers(30)).map((u) => [u.uid, [u.plan, tokensLeft(u.tokens!), u.tokens!.state]]));
    expect(states).toEqual({
      fine: ['plus', 81, 'fine'], few: ['plus', 80, 'near'], out: ['plus', 16, 'reached'], over: ['pro', 0, 'reached'], bought: ['pro', 500, 'fine'], new: ['free', 250, 'fine'], last: ['free', 17, 'fine'],
    });
    expect((await planUse()).sort((a, b) => a.plan.localeCompare(b.plan))).toEqual([{ plan: 'free', people: 2, out: 0, few: 0 }, { plan: 'plus', people: 3, out: 1, few: 1 }, { plan: 'pro', people: 2, out: 1, few: 0 }]);
    expect((await getAppUser('bought'))!.tokens).toMatchObject({ used: 830, limit: 800, extra: 500 });
    expect(new Date((await getAppUser('bought'))!.tokens!.resetsAt!).toISOString()).toBe(RESETS);
  });

  it('ran out in a month when something was refused in it, also for someone who has bought more since', async () => {
    const at = '2026-11-28T10:00:00.000Z';
    await upsertUsers(pool(), [{ uid: 'refused', ...has('plus', 10, 500) }]);
    await upsertTokenMonths(pool(), [month('refused', 390, { limitReachedAt: at }), month('fine', 399)]);
    expect(await tokenTotals('2026-11')).toMatchObject({ people: 2, ranOut: 1 });
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.ranOutAt?.toISOString(), p.tokens?.state])).toEqual([['fine', undefined, undefined], ['refused', at, 'fine']]);
    expect(await monthOf('refused', '2026-11')).toMatchObject({ used: 390, ranOutAt: new Date(at) });
    expect(await monthOf('refused', '2026-12')).toBeUndefined();
  });

  it('have one point per day, up to today', async () => {
    await upsertTokenMonths(pool(), [month('u1', 187, { days: { '2026-11-01': 170, '2026-11-30': 17 } }), month('u2', 17, { days: { '2026-11-30': 17 } })]);
    const days = await tokensByDay('2026-11', undefined, new Date('2026-12-05T10:00:00Z'));
    expect([days.length, days[0], days.at(-1)]).toEqual([30, { day: '2026-11-01', tokens: 170 }, { day: '2026-11-30', tokens: 34 }]);
    expect((await tokensByDay('2026-11', 'u2', new Date('2026-12-05T10:00:00Z'))).at(-1)!.tokens).toBe(17);
    expect((await tokensByDay('2026-11', undefined, new Date('2026-11-04T23:59:00Z'))).map((d) => d.tokens)).toEqual([170, 0, 0, 0]);
    // February ends sooner, and December in the next year.
    expect((await tokensByDay('2027-02', undefined, new Date('2027-05-01T00:00:00Z'))).at(-1)!.day).toBe('2027-02-28');
    expect([monthName('2026-12'), monthName('2026-12', 'short')]).toEqual(['December 2026', 'Dec']);
  });

  it('are stored however the backend words them', async () => {
    const odd = { ...month('u1', -5), costUsd: 'x', days: { '2026-11-31': 5, '2026-10-01': 6, '2026-11-02': 7 }, actions: { guide: { new: 2.7, saved: null, tokens: 17.5, costUsd: '1' }, empty: null } } as unknown as ApiTokenMonth;
    expect(await upsertTokenMonths(pool(), [odd, month('', 5), month('u2', 5, { month: '2026-13' })])).toBe(1);
    expect(await query('select uid, used::float8 as used, cost_usd::float8 as cost, days, actions from token_months')).toEqual([{
      uid: 'u1', used: 0, cost: 0, days: { '2026-11-02': 7 },
      actions: { guide: { new: 3, saved: 0, tokens: 17.5, costUsd: 0, savedUsd: 0 }, empty: { new: 0, saved: 0, tokens: 0, costUsd: 0, savedUsd: 0 } },
    }]);
    // A plan that isn't known here yet, half an answer, and a number that is no date.
    const users = [
      { uid: 'a', tokens: { plan: 'max', used: 1, limit: 5000, extra: -3, resetsAt: 'soon' } }, { uid: 'b', plan: 'subscriber', tokens: { limit: 400 } }, { uid: 'c', plan: 'subscriber', tokens: { plan: 'pro', used: 5 } }, { uid: 'd', tokens: null },
    ] as unknown as ApiUser[];
    await upsertUsers(pool(), users);
    expect(await query('select uid, plan, tokens_used::float8 as used, tokens_limit::float8 as most, tokens_extra::float8 as extra, tokens_resets_at as over from app_users order by uid')).toEqual([
      { uid: 'a', plan: 'free', used: 1, most: 5000, extra: 0, over: null }, { uid: 'b', plan: 'plus', used: 0, most: 400, extra: 0, over: null }, { uid: 'c', plan: 'plus', used: null, most: null, extra: null, over: null }, { uid: 'd', plan: 'free', used: null, most: null, extra: null, over: null },
    ]);
  });
});

describe('several accounts of one person', () => {
  const guides = (n: number, saved = 0) => ({ guide: { new: n, saved, tokens: n * 17, costUsd: n * 0.16, savedUsd: saved * 0.17 } });
  beforeEach(async () => {
    await live();
    // Someone who was a guest first, and has made one more account since. Noor has nothing to do with them.
    await upsertUsers(pool(), [
      { uid: 'guest', isAnonymous: true, person: 'maya', lastSignInAt: '2026-11-21T10:00:00Z', ...has('free', 0, 60) }, { uid: 'named', displayName: 'Maya', person: 'maya', ...has('pro', 620, 60) },
      { uid: 'third', isAnonymous: true, person: 'maya', lastSignInAt: '2026-11-20T10:00:00Z', ...has('free', 0, 60) }, { uid: 'noor', displayName: 'Noor', ...has('plus', 390) },
    ]);
    await upsertTokenMonths(pool(), [
      month('guest', 170, { costUsd: 1.5, savedUsd: 0.34, days: { '2026-11-03': 170 }, actions: guides(10, 2), updatedAt: '2026-11-03T10:00:00Z' }),
      month('named', 510, { costUsd: 5, days: { '2026-11-03': 340, '2026-11-20': 170 }, actions: guides(30), updatedAt: '2026-11-20T10:00:00Z' }),
      month('noor', 340, { costUsd: 3, days: { '2026-11-20': 340 }, actions: guides(20) }),
    ]);
  });

  it('count as one, under the name they have, and with the plan that any of them has', async () => {
    expect(await tokenTotals('2026-11')).toEqual({ people: 2, used: 1020, cost: 9.5, savedCost: 0.34, saved: 2, ranOut: 0 });
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.display_name, p.accounts, p.used, p.cost, p.new, p.saved, p.plan, tokensLeft(p.tokens!)])).toEqual([['named', 'Maya', 2, 680, 6.5, 40, 2, 'pro', 240], ['noor', 'Noor', 1, 340, 3, 20, 0, 'plus', 10]]);
    expect((await planUse()).sort((a, b) => a.plan.localeCompare(b.plan))).toEqual([{ plan: 'plus', people: 1, out: 1, few: 0 }, { plan: 'pro', people: 1, out: 0, few: 0 }]);
    // The one that hasn't been used either.
    for (const uid of ['guest', 'named', 'third']) {
      expect(await monthOf(uid, '2026-11'), uid).toEqual({ used: 680, ranOutAt: null, cost: 6.5, savedCost: 0.34, new: 40, saved: 2 });
      expect((await tokensByAction('2026-11', uid)).map((a) => [a.new, a.saved]), uid).toEqual([[40, 2]]);
      expect((await tokensByDay('2026-11', uid)).filter((d) => d.tokens), uid).toEqual([{ day: '2026-11-03', tokens: 510 }, { day: '2026-11-20', tokens: 170 }]);
    }
    expect((await tokensByAction('2026-11')).map((a) => a.new)).toEqual([60]);
    expect((await otherAccounts('named')).map((o) => o.uid)).toEqual(['guest', 'third']);
    expect(await otherAccounts('noor')).toEqual([]);
  });

  it('ran out once any of them was refused something', async () => {
    const at = new Date();
    await upsertTokenMonths(pool(), [month('guest', 195, { month: thisMonth(), limitReachedAt: at.toISOString() }), month('named', 0, { month: thisMonth() }), month('noor', 5, { month: thisMonth() })]);
    expect(await tokenTotals(thisMonth())).toMatchObject({ people: 2, ranOut: 1 });
    expect((await tokenPeople(thisMonth())).map((p) => [p.uid, p.ranOutAt])).toEqual([['named', at], ['noor', null]]);
    expect((await monthOf('third', thisMonth()))!.ranOutAt).toEqual(at);
  });

  it('no longer count once they are deleted', async () => {
    await insertAppAudit(pool(), [{ id: 'd1', occurredAt: new Date().toISOString(), action: 'account.delete', targetUid: 'guest', actor: { type: 'user', id: 'guest' }, source: 'app', details: {} }]);
    expect((await otherAccounts('named')).map((o) => o.uid)).toEqual(['third']);
    expect((await tokenPeople('2026-11')).map((p) => [p.uid, p.accounts, p.used])).toEqual([['named', 1, 510], ['noor', 1, 340]]);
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
    f.state.prices = { ...PRICE_LIST, version: '2', startTokens: 100, plans: [...PRICE_LIST.plans.slice(0, 2), { plan: 'max', name: 'World Guide Max', tokens: 5000, usd: 49.99 }, { plan: 'pro' }], packs: 'none', actions: [PRICES[1], PRICES[1], { action: 'map_pins', tokens: 3 }] };
    expect(await syncWorldGuide(f.api, system)).toMatchObject({ prices: 2 });
    const now = await tokenSystem();
    expect(now).toMatchObject({ system: { version: '2', startTokens: 100, packs: [] }, prices: [{ action: 'venue_search' }, { action: 'map_pins', label: 'map_pins', usd: 0, basis: null }] });
    expect(Object.keys(now!.system.plans)).toEqual(['free', 'plus']);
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
    await upsertUsers(pool(), [{ uid: 'u3', ...has('plus', 5, 5) }]);
    await insertAppAudit(pool(), [deletion('u3')]);
    expect(await getAppUser('u3')).toMatchObject({ auth_deleted: true, tokens: null });
  });
});

describe('changing how many tokens someone gets', () => {
  let asked: { url: string; body: Record<string, unknown> }[];
  let status: number;
  const signIn = async (role: string) => {
    const admin = await one<{ id: string }>(`insert into admins (user_name, email, role, source) values ($1, $1, $2, 'scim') returning id`, [`${role}@contoso.example`, role]);
    await query(`insert into sessions (id_hash, admin_id, expires_at) values ($1, $2, now() + interval '1 hour')`, [sha256(role), admin!.id]);
    cookie.token = role;
    return admin!.id;
  };
  const send = (tokens: string, fields: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ uid: 'u1', tokens, ...fields })) form.set(name, value);
    return setTokenLimit({}, form);
  };
  const standings = () => query<{ uid: string; used: number; most: number; extra: number }>('select uid, tokens_used::float8 as used, tokens_limit::float8 as most, tokens_extra::float8 as extra from app_users order by uid');

  beforeEach(async () => {
    await upsertUsers(pool(), [{ uid: 'u1', email: 'maya@letters.example', displayName: 'Maya', ...has('plus', 390) }]);
    await live();
    Object.assign(process.env, { WORLD_GUIDE_ADMIN_API_URL: 'https://fn.example/adminApi', WORLD_GUIDE_ADMIN_API_KEY: 'k' });
    [asked, status] = [[], 200];
    vi.stubGlobal('fetch', async (url: string | URL, init: RequestInit) => {
      asked.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return status === 200 ? Response.json({ ok: true, limitUsd: 35, previousLimitUsd: null }) : new Response('no such user', { status });
    });
  });

  it('asks the backend, and shows it before the next sync', async () => {
    const id = await signIn('editor');
    expect((await getAppUser('u1'))!.tokens!.state).toBe('reached');
    expect(await send('3,500', { reason: 'Tests the app for us' })).toEqual({ ok: '3,500 tokens a month from now on' });
    expect(asked).toEqual([{ url: 'https://fn.example/adminApi/users/u1/token-limit', body: { actor: { id, email: 'editor@contoso.example' }, limitUsd: 35, reason: 'Tests the app for us' } }]);
    expect((await getAppUser('u1'))!.tokens).toMatchObject({ used: 390, limit: 3500, extra: 0, state: 'fine' });
    const [entry] = await listAudit({ limit: 1 }, false);
    expect(entry).toMatchObject({ action: 'appuser.limit.update', target_id: 'u1', details: { tokens: 3500, before: 400, reason: 'Tests the app for us', simulated: false } });
    // The reason can say who it is.
    for (const action of ['appuser.limit.update', 'tokens.limit']) expect(maskDetails(action, entry!.details, true)).toMatchObject({ tokens: 3500, before: 400, reason: '***' });

    // Fewer than what is used up already stop them right away.
    expect(await send('0')).toEqual({ ok: '0 tokens a month from now on' });
    expect((await getAppUser('u1'))!.tokens).toMatchObject({ limit: 0, state: 'reached' });
  });

  it('changes it for all accounts of the same person, and so does a new trial', async () => {
    await upsertUsers(pool(), [
      { uid: 'u1', displayName: 'Maya', person: 'maya', usedDays: ['2026-11-30'], ...has('plus', 390, 20) }, { uid: 'guest', person: 'maya', usedDays: ['2026-11-30'], ...has('free', 0, 20) }, { uid: 'noor', usedDays: ['2026-11-30'], ...has('free', 5, 600) },
    ]);
    await signIn('editor');
    expect(await send('3000')).toEqual({ ok: '3,000 tokens a month from now on' });
    expect(asked).toHaveLength(1); // the backend knows whose accounts they are
    expect((await standings()).map((u) => [u.uid, u.most])).toEqual([['guest', 3000], ['noor', 50], ['u1', 3000]]);
    // Each account goes back to what its own plan comes with.
    expect(await send('400')).toEqual({ ok: 'Back to the usual 400 tokens a month' });
    expect((await standings()).map((u) => [u.uid, u.most])).toEqual([['guest', 50], ['noor', 50], ['u1', 400]]);

    const reset = (uid: string) => {
      const form = new FormData();
      form.set('uid', uid);
      return resetTrial({}, form);
    };
    vi.stubGlobal('fetch', async () => Response.json({ ok: true, previousUsedDays: ['2026-11-30'] }));
    expect(await reset('guest')).toEqual({ ok: 'Free trial reset (1 of 5 days were used)' });
    expect(await query('select uid, cardinality(used_days) as days from app_users order by uid')).toEqual([{ uid: 'guest', days: 0 }, { uid: 'noor', days: 1 }, { uid: 'u1', days: 0 }]);
    // They have the tokens to start with again, and someone who has more keeps them.
    await reset('noor');
    expect((await standings()).map((u) => [u.uid, u.extra])).toEqual([['guest', 250], ['noor', 600], ['u1', 250]]);
  });

  it('gives back what comes with the plan, also when that is another number some day', async () => {
    await signIn('owner');
    await send('4000');
    await send('400');
    expect(asked.map((a) => a.body.limitUsd)).toEqual([40, null]);
    expect(await standings()).toEqual([{ uid: 'u1', used: 390, most: 400, extra: 0 }]);
    expect((await listAudit({ limit: 1 }, false))[0]!.details).toMatchObject({ tokens: 400, before: 4000 });
  });

  it('takes whole numbers, from people who may change something, for accounts that exist', async () => {
    await signIn('editor');
    for (const wrong of ['', 'lots', '-5', '1e3', '100001', '20.5', '$20']) expect(await send(wrong), wrong).toEqual({ error: 'Enter a whole number, up to 100,000.' });
    expect(await send('30', { uid: 'u9' })).toEqual({ error: 'User not found.' });
    await query(`update app_users set auth_deleted = true where uid = 'u1'`);
    expect(await send('30')).toEqual({ error: 'User not found.' });
    await query('update app_users set auth_deleted = false');
    await signIn('viewer');
    expect((await send('30')).error).toBeTruthy();
    expect([asked, (await standings())[0]!.most]).toEqual([[], 400]);
  });

  it('changes nothing when the backend refuses, or has no tokens yet', async () => {
    await signIn('editor');
    status = 500;
    expect(await send('30')).toEqual({ error: 'World Guide backend refused the change. See the audit log for details.' });
    expect((await listAudit({ limit: 1 }, false))[0]).toMatchObject({ action: 'appuser.limit.update', outcome: 'failure', details: { error: 'World Guide API POST /users/{uid}/token-limit failed: 500 no such user' } });
    expect((await standings())[0]!.most).toBe(400);
    asked.length = 0;
    const none = { error: 'The backend that is live now has no tokens yet. They come with its next deploy.' };
    await upsertUsers(pool(), [{ uid: 'u1', plan: 'subscriber' }]);
    expect(await send('30')).toEqual(none);
    await upsertUsers(pool(), [{ uid: 'u1', ...has('plus', 390) }]);
    await replaceTokenPrices(pool(), [], {});
    expect(await send('30')).toEqual(none);
    expect(asked).toEqual([]);
  });

  it('works in the demo without a backend, and is written down there as the backend would', async () => {
    await signIn('editor');
    await setSetting('demo_data', true);
    expect(await send('3000', { reason: 'For the video' })).toEqual({ ok: '3,000 tokens a month from now on' });
    await send('400');
    expect(asked).toEqual([]);
    expect(await query('select action, target_uid, details from app_audit_events order by occurred_at')).toEqual([
      { action: 'tokens.limit', target_uid: 'u1', details: { limitUsd: 30, previousLimitUsd: null, reason: 'For the video' } }, { action: 'tokens.limit', target_uid: 'u1', details: { limitUsd: null, previousLimitUsd: 30, reason: null } },
    ]);
  });
});

describe('the demo’s own tokens', () => {
  const now = Date.parse('2026-12-26T20:00:00Z');
  const rand = rng(7);
  const users = Array.from({ length: 60 }, (_, i) => {
    const plan: Plan = i % 4 === 0 ? 'pro' : i % 4 === 1 ? 'plus' : 'free';
    // Everyone would like twice as much as they get.
    return { uid: `u${i}`, plan, joined: 1 + Math.floor(rand() * 119), weight: { free: 2, plus: 0.28, pro: 0.56 }[plan], premiumShare: 0.3, days: plan === 'free' ? 5 : undefined };
  });
  const wanted = generateUsage(users, rand, { now });
  const maya = ['u2', 'u3', 'u6']; // three accounts of one person
  const spent = spendTokens(wanted, users, now, { people: [maya], usual: users.filter((u) => !maya.includes(u.uid)) });

  it('let nobody use more than they have', () => {
    const requests = new Map<string, typeof wanted>();
    for (const r of spent.rows) requests.set(r.requestId!, [...(requests.get(r.requestId!) ?? []), r]);
    const used = new Map<string, number>(); // by person, and by the month they are in
    for (const calls of requests.values()) {
      const { uid, at, tier, operation } = calls.find((c) => c.provider !== 'google')!;
      const user = users.find((u) => u.uid === uid)!;
      const payday = Math.min(28, new Date(now - user.joined * 86_400_000).getUTCDate());
      const month = user.plan === 'free' ? at.toISOString().slice(0, 7) : new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - (at.getUTCDate() < payday ? 1 : 0), 1)).toISOString().slice(0, 7);
      const key = `${maya.includes(uid) ? maya[0] : uid} ${month}`;
      used.set(key, (used.get(key) ?? 0) + (operation === 'itinerary_chat' ? 1 : tier === 'premium' ? 38 : 17));
    }
    for (const u of users.filter((u) => !maya.includes(u.uid) || u.uid === maya[0])) {
      const isRaised = u.uid === spent.raised.uid;
      const beyond = [...used].filter(([key]) => key.startsWith(`${u.uid} `)).reduce((n, [, tokens]) => n + Math.max(0, tokens - (isRaised ? RAISED.tokens : PLANS[u.plan].tokens)), 0);
      const bought = spent.bought.filter((b) => b.uid === u.uid).reduce((n, b) => n + b.tokens, 0);
      // The last guide of a month may be about a famous place, which takes 21 more than there have to be.
      expect(beyond, u.uid).toBeLessThanOrEqual(250 + bought + 21 * 5);
      const purse = spent.purses.get(u.uid)!;
      expect(purse.extra, u.uid).toBeGreaterThanOrEqual(0);
      expect(purse.limit, u.uid).toBe(isRaised ? RAISED.tokens : PLANS[u.plan].tokens);
    }
    expect(spent.rows.length).toBeLessThan(wanted.length * 0.8);
    expect(spent.ranOut.size).toBeGreaterThan(20);
    // The calls of one request stay together.
    for (const [id, calls] of requests) expect(calls.length, id).toBe(wanted.filter((r) => r.requestId === id).length);
  });

  it('are the same with every account of a person, and some people buy more or get a number of their own', () => {
    expect(new Set(maya.map((uid) => spent.purses.get(uid))).size).toBe(1);
    const buyers = [...new Set(spent.bought.map((b) => b.uid))].map((uid) => users.find((u) => u.uid === uid)!);
    expect(buyers.map((u) => u.plan === 'free').sort()).toEqual([false, false, true]);
    expect(buyers.some((u) => maya.includes(u.uid) || u.uid === spent.raised.uid)).toBe(false);
    expect(spent.raised.before).toBe(800);
  });
});
