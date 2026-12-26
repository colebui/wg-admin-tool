import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { resetDb } from './helpers';
import RiskPage from '@/app/(console)/risk/page';
import { RiskCard } from '@/components/Risk';
import { closePool, one, pool, query } from '@/lib/db';
import { sha256 } from '@/lib/crypto';
import { maskDetails } from '@/lib/mask';
import { mostInWords, pointList, riskOf, risks, riskSystem, riskTotals, signLabel } from '@/lib/risk';
import { getSession } from '@/lib/session';
import { setSetting, type RiskRules } from '@/lib/settings';
import { insertAppAudit, STREAMS, syncWorldGuide, upsertRisks, upsertUsers, WorldGuideApi, type ApiRisk } from '@/lib/worldguide';

const cookie = vi.hoisted(() => ({ token: undefined as string | undefined }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookie.token ? { value: cookie.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock('@/components/KeepFresh', () => ({ KeepFresh: () => null })); // needs a browser

beforeEach(resetDb);
afterEach(() => void (cookie.token = undefined));
afterAll(closePool);

/** Made up. The real numbers are only in World Guide's database. */
const RULES: RiskRules = {
  points: { apple_sign_in: { 1: -13 }, burst: { 40: 29 }, moon_phase: { 7: 3 }, apple_account: { 9: 31, 4: 17 } },
  most: { behavior: 57, moods: 9, network: 19 },
  levels: { check: 37, block: 61, review: 83 },
  blockNeeds: 23,
};
const MADE = { sign: 'apple_account', points: 31, text: '9 accounts made with the same Apple Account within 30 days', on: null };
const RUSH = { sign: 'burst', points: 29, text: '44 new guides within an hour', on: '2026-12-20' };

/** Someone who would have been blocked on December 20, and is only left with one sign of it now. */
const risk = (uid: string, patch: Partial<ApiRisk> = {}): ApiRisk => ({
  uid, seenAt: '2026-12-26T10:00:00.000Z', score: 31, level: 'none', reasons: [MADE],
  highest: { score: 60, level: 'check', reasons: [MADE, RUSH], on: '2026-12-20' }, ...patch,
});
const system = { actorType: 'system', actorName: 'test' } as const;

/** A backend with these scores, or without any when they are null. */
function backend(accounts: ApiRisk[] | null, rules: unknown = RULES) {
  const state = { accounts, rules };
  const api = new WorldGuideApi('https://fn.example/adminApi', 'k', (async (input: string | URL) => {
    const path = new URL(String(input)).pathname.replace('/adminApi', '');
    if (path === STREAMS.risk.path && state.accounts) return Response.json({ accounts: state.accounts, rules: state.rules, nextCursor: null });
    const required = (['users', 'usage', 'audit'] as const).find((s) => STREAMS[s].path === path);
    return required ? Response.json({ [STREAMS[required].rows]: [], nextCursor: null }) : new Response('{}', { status: 404 });
  }) as typeof fetch);
  return { state, sync: () => syncWorldGuide(api, system) };
}

async function signIn(role: string, privacy = true) {
  const admin = await one<{ id: string }>(`insert into admins (user_name, role, source) values ($1, $2, 'scim') returning id`, [`${role}@contoso.example`, role]);
  await query(`insert into sessions (id_hash, admin_id, privacy_mode, expires_at) values ($1, $2, $3, now() + interval '1 hour')`, [sha256(role), admin!.id, privacy]);
  cookie.token = role;
}
const words = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, '’').replace(/\s+/g, ' ');
const page = async () => words(renderToStaticMarkup(await RiskPage()));

describe('risk scores', () => {
  it('wait for a backend that has them, and then for someone to say what gives how many points', async () => {
    await signIn('viewer');
    const f = backend(null);
    expect((await f.sync()).error).toBeUndefined();
    expect(await riskSystem()).toBeNull();
    expect(await page()).toContain('Not live yet');
    Object.assign(f.state, { accounts: [], rules: null });
    await f.sync();
    expect(await riskSystem()).toEqual({ rules: null });
    expect(await page()).toContain('No points yet');
    Object.assign(f.state, { rules: RULES });
    await f.sync();
    expect(await riskSystem()).toEqual({ rules: RULES });
    expect(await page()).toContain('Nobody has asked for a guide or a plan in the last four weeks.');
  });

  it('come with every sync, and go once the backend has nothing to go by any more', async () => {
    await upsertUsers(pool(), [{ uid: 'u1', email: 'one@x.example', displayName: 'One' }]);
    const f = backend([risk('u1'), risk('u2', { score: 72, level: 'block', reasons: [RUSH] })]);
    expect(await f.sync()).toMatchObject({ risk: 2 });
    expect((await risks()).map((r) => [r.uid, r.display_name, r.is_anonymous, r.score, r.level, r.highest.score])).toEqual([['u2', null, true, 72, 'block', 60], ['u1', 'One', false, 31, 'none', 60]]);
    expect(await riskOf('u1')).toEqual({
      seen_at: new Date('2026-12-26T10:00:00Z'), score: 31, level: 'none', reasons: [MADE],
      highest: { score: 60, level: 'check', reasons: [MADE, RUSH], on: '2026-12-20' },
    });
    f.state.accounts = [risk('u1', { score: 0, reasons: [] })];
    await f.sync();
    expect([(await riskOf('u1'))!.score, await riskOf('u2')]).toEqual([0, null]);
    // A list that didn't arrive says nothing about anyone.
    f.state.accounts = {} as never;
    expect((await f.sync()).error).toMatch(/risk sent no "accounts" list/);
    f.state.accounts = null;
    await f.sync();
    expect((await risks()).map((r) => r.uid)).toEqual(['u1']);
  });

  it('are stored however the backend words them', async () => {
    const odd = [
      risk('high', { score: 1e6, level: 'exile', reasons: [{ sign: 'burst', points: '9' as never, text: 'Fast' }, { sign: '', points: 5, text: 'x' }, { ...RUSH, on: 'yesterday' }, null as never], highest: undefined }),
      risk('low', { score: -20, level: null as never, reasons: 'many' as never, highest: { score: 5, level: 'none', on: 'some day' } }),
      risk('', {}), risk('never', { seenAt: 'soon' }),
    ];
    expect(await upsertRisks(pool(), odd, { rules: { points: { burst: { 40: 29, 50: 'more' } }, levels: RULES.levels } })).toBe(2);
    const fast = [{ sign: 'burst', points: 0, text: 'Fast', on: null }, { ...RUSH, on: null }];
    expect((await risks()).map(({ uid, score, level, reasons, highest }) => ({ uid, score, level, reasons, highest }))).toEqual([
      // One without a worst day has had no worse one than this.
      { uid: 'high', score: 100, level: 'exile', reasons: fast, highest: { score: 100, level: 'exile', reasons: fast, on: '2026-12-26' } },
      { uid: 'low', score: 0, level: 'none', reasons: [], highest: { score: 0, level: 'none', reasons: [], on: '2026-12-26' } },
    ]);
    expect(await riskSystem()).toEqual({ rules: { points: { burst: { 40: 29 } }, most: {}, levels: RULES.levels, blockNeeds: 0 } });
    // Rules that say nothing are none.
    for (const rules of [undefined, 'secret', {}, { points: {}, levels: { check: 1 } }]) {
      await setSetting('risk_rules', RULES);
      await upsertRisks(pool(), [], { rules });
      expect(await riskSystem()).toBeNull();
    }
  });

  it('go with the account they belong to, whichever comes first, and so does the person', async () => {
    const f = backend([risk('u1'), risk('u2')]);
    await upsertUsers(pool(), [{ uid: 'u1', person: 'p' }, { uid: 'u2', person: 'p' }]);
    await f.sync();
    await insertAppAudit(pool(), [{ id: 'd1', occurredAt: new Date().toISOString(), action: 'account.delete', targetUid: 'u1', actor: { type: 'user', id: 'u1' }, source: 'app', details: {} }]);
    expect(await query('select uid, person from app_users order by uid')).toEqual([{ uid: 'u1', person: null }, { uid: 'u2', person: 'p' }]);
    expect(await riskOf('u1')).toBeNull();
    // The backend's last word about someone can still be on its way when the account is gone.
    await f.sync();
    expect((await risks()).map((r) => r.uid)).toEqual(['u2']);
  });

  it('say how many accounts each level would be for, now and on their worst day', async () => {
    const at = (level: string, worst: string, uid: string) => risk(uid, { level, highest: { score: 90, level: worst, on: '2026-12-20' } });
    await upsertRisks(pool(), [at('none', 'none', 'a'), at('none', 'check', 'b'), at('check', 'block', 'c'), at('check', 'review', 'd'), at('review', 'review', 'e'), at('exile', 'exile', 'f')], { rules: RULES });
    expect(await riskTotals()).toEqual({ accounts: 6, now: { check: 2, block: 0, review: 1 }, worst: { check: 1, block: 1, review: 2 } });
  });

  it('have rules that read as sentences, also for a sign this console doesn’t know', () => {
    expect(pointList(RULES).map((p) => [signLabel(p.sign, String(p.from)), p.points])).toEqual([
      ['4 accounts made with one Apple Account in 30 days', 17], ['9 accounts made with one Apple Account in 30 days', 31],
      ['40 new guides within an hour', 29], ['Signed in with Apple', -13], ['Moon phase, from 7 on', 3],
    ]);
    expect(mostInWords(RULES, String)).toBe('What someone does gives 57 points at most, the network they come from 19, moods 9.');
    expect(mostInWords({ ...RULES, most: { network: 19 } }, String)).toBe('The network they come from gives 19 points at most.');
    expect(mostInWords({ ...RULES, most: {} }, String)).toBe('');
  });
});

describe('what gives how many points', () => {
  /** Every number of the rules. The scores themselves have none of them. */
  const NUMBERS = /\b(13|29|3|17|57|9|19|37|61|83|23)\b/;
  const cards = async () => {
    const [session, account] = [(await getSession())!, (await riskOf('u1'))!];
    return words(renderToStaticMarkup(RiskCard({ risk: account, session })));
  };
  /** Without what the backend wrote itself, which says how many of something there were and not what that gives. */
  const ownNumbers = async () => `${await page()} ${await cards()}`.replaceAll(MADE.text, '').replaceAll(RUSH.text, '').match(NUMBERS)?.[0];

  beforeEach(async () => {
    await upsertUsers(pool(), [{ uid: 'u1', email: 'one@x.example', displayName: 'One Person' }]);
    await upsertRisks(pool(), [risk('u1')], { rules: RULES });
  });

  it('isn’t in a recording, because whoever knows it knows how to stay below', async () => {
    await signIn('viewer');
    expect(await page()).toContain('*** new guides within an hour ***');
    expect(await page()).toMatch(/Would be blocked for a day .*, from \*{3} points on\. In the last four weeks: 0\./);
    expect(await cards()).toMatch(/44 new guides within an hour Dec 20 \*{3}/);
    expect(await ownNumbers()).toBeUndefined();
    // Neither is it in World Guide's log, where the backend writes down who changed it.
    const entry = { rules: RULES, reason: 'Too many honest people were on the list' };
    expect([maskDetails('risk.rules', entry, true), maskDetails('risk.rules', entry, false)]).toEqual([{ ...entry, rules: '***' }, entry]);
  });

  it('is there for an editor without privacy mode, and for everyone when it is the demo’s', async () => {
    await signIn('editor', false);
    expect(await page()).toMatch(/40 new guides within an hour \+29 .*Signed in with Apple −13 .*Nobody would be blocked for less than 23 points/);
    expect(await cards()).toMatch(/31 of 100 .*60 on Dec 20 , the highest of the last four weeks .*44 new guides within an hour Dec 20 \+29/);
    await signIn('viewer');
    expect(await ownNumbers()).toBeUndefined();
    await setSetting('demo_data', true);
    expect(await page()).toMatch(/O\*{3} P\*{3} .*40 new guides within an hour \+29/);
  });
});
