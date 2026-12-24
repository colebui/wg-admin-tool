import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, query, one } from '@/lib/db';
import { WorldGuideApi, syncWorldGuide, TRACES_NOT_DEPLOYED } from '@/lib/worldguide';
import { dailySpend, spendSummary } from '@/lib/spend';
import fixture from './fixtures/traces.json';

beforeAll(resetDb);
afterAll(closePool);

const ev = (id: string, uid: string, cost: number, at = '2026-12-01T10:00:00.000Z') => ({
  id, uid, occurredAt: at, provider: 'openai', model: 'gpt-4o', operation: 'place_content', inputTokens: 3000,
  cachedInputTokens: 1000, outputTokens: 900, characters: 0, requests: 1, costUsd: cost, priceVersion: '2026-12-03',
  requestId: `r-${id}`, placeId: 'ChIJx', tier: 'standard',
});

/** A fake adminApi that pages through fixed data, two rows per page. */
function fakeApi(data: { users: unknown[]; usage: unknown[]; audit: unknown[]; traces?: unknown[] }) {
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}${url.search}`);
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer k');
    if (init?.method === 'POST') return Response.json({ ok: true, previousUsedDays: ['2026-11-30'] });
    const stream = url.pathname.split('/').at(-1) as 'users' | 'usage' | 'audit' | 'traces';
    if (!data[stream]) return new Response('{"error":"not_found"}', { status: 404 });
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const rows = data[stream]!.slice(start, start + 2);
    const next = start + 2 < data[stream]!.length ? String(start + 2) : null;
    return Response.json({ [stream === 'users' ? 'users' : 'events']: rows, nextCursor: next });
  }) as typeof fetch;
  return { api: new WorldGuideApi('https://fn.example/adminApi', 'k', fetchImpl), calls, data };
}

describe('World Guide sync', () => {
  it('pulls every page of users, usage and audit, idempotently', async () => {
    const f = fakeApi({
      users: [
        { uid: 'u1', email: 'one@x.com', displayName: 'One', providers: ['apple.com'], isAnonymous: false, plan: 'free', usedDays: ['2026-11-30'], createdAt: '2026-11-01T00:00:00Z' },
        { uid: 'u2', isAnonymous: true, plan: 'free', usedDays: [] },
        { uid: 'u3', email: 'three@x.com', plan: 'subscriber' },
      ],
      usage: [ev('e1', 'u1', 0.02), ev('e2', 'u1', 0.03), ev('e3', 'u2', 0.01)],
      audit: [],
      traces: [],
    });
    const r = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(r).toEqual({ users: 3, usage: 3, audit: 0, traces: 0 });
    const again = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(again.usage).toBe(0); // resumes from the stored cursor; rows are deduped by id anyway
    expect(await one('select count(*)::int as n from usage_events')).toEqual({ n: 3 });
    expect(await one(`select used_days from app_users where uid = 'u1'`)).toEqual({ used_days: ['2026-11-30'] });
  });

  it('stores Claude usage and counts it as Anthropic spend', async () => {
    await query(`delete from sync_state where stream = 'usage'`); // the fake API's cursor is a row index
    const claude = { ...ev('claude-1', 'u1', 0.0125, new Date().toISOString()), provider: 'anthropic', model: 'claude-sonnet-5-6' };
    await syncWorldGuide(fakeApi({ users: [], usage: [claude], audit: [], traces: [] }).api, { actorType: 'system', actorName: 'test' });
    const today = (await dailySpend(7, 'u1')).at(-1)!;
    expect(today.anthropic).toBeCloseTo(0.0125);
    expect(today.total).toBeCloseTo(0.0125);
    await query(`delete from usage_events where id = 'claude-1'`);
  });

  it('accepts a provider it has never heard of, and counts it as Other', async () => {
    await query(`delete from sync_state where stream = 'usage'`);
    const at = new Date().toISOString();
    const rows = [
      { ...ev('new-1', 'u1', 0.5, at), provider: 'brand_new_service', model: 'search-v1', operation: 'venue_lookup' },
      { ...ev('new-2', 'u1', 0.25, at), provider: '' }, // nothing to show, but it still cost money
    ];
    const r = await syncWorldGuide(fakeApi({ users: [], usage: rows, audit: [], traces: [] }).api, { actorType: 'system', actorName: 'test' });
    expect(r).toMatchObject({ usage: 2 });
    expect(r.error).toBeUndefined();
    const today = (await dailySpend(7, 'u1')).at(-1)!;
    expect(today.other).toBeCloseTo(0.75);
    expect(today.total).toBeCloseTo(0.75);
    expect(await one(`select provider from usage_events where id = 'new-2'`)).toEqual({ provider: 'unknown' });
    await query(`delete from usage_events where id like 'new-%'`);
  });

  it('counts what scheduled jobs spend, without counting them as a user', async () => {
    await query(`delete from sync_state where stream = 'usage'`);
    const at = new Date().toISOString();
    const rows = [
      ev('job-1', 'u1', 0.02, at),
      { ...ev('job-2', 'system', 0.1, at), provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'event_discovery' },
    ];
    await syncWorldGuide(fakeApi({ users: [], usage: rows, audit: [], traces: [] }).api, { actorType: 'system', actorName: 'test' });
    const s = await spendSummary(7);
    expect(s.cost).toBeCloseTo(0.12);
    expect(s.systemCost).toBeCloseTo(0.1);
    expect(s.activeUsers).toBe(1);
    await query(`delete from usage_events where id like 'job-%'`);
  });

  it('mirrors account.delete by anonymising the user locally', async () => {
    const f = fakeApi({
      users: [],
      usage: [],
      audit: [{ id: 'a1', occurredAt: '2026-12-02T00:00:00Z', action: 'account.delete', actor: { type: 'user', id: 'u1' }, targetUid: 'u1', source: 'app', details: { listsDeleted: 1 } }],
    });
    await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(await one(`select count(*)::int as n from usage_events where uid = 'u1'`)).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from usage_events where uid = 'deleted' and anonymized_at is not null`)).toEqual({ n: 2 });
    expect(await one(`select email, display_name, auth_deleted from app_users where uid = 'u1'`)).toEqual({ email: null, display_name: null, auth_deleted: true });
  });

  it('records failures in sync_state and the audit log', async () => {
    const broken = new WorldGuideApi('https://fn.example/adminApi', 'k', (async () => new Response('nope', { status: 401 })) as unknown as typeof fetch);
    const r = await syncWorldGuide(broken, { actorType: 'system', actorName: 'test' });
    expect(r.error).toMatch(/401/);
    const last = await one<{ action: string; outcome: string }>('select action, outcome from audit_log order by id desc limit 1');
    expect(last).toEqual({ action: 'sync.run', outcome: 'failure' });
  });

  it('pulls OpenTelemetry traces with their spans, idempotently', async () => {
    const traces = fixture.events;
    const f = fakeApi({ users: [], usage: [], audit: [], traces });
    const r = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(r.error).toBeUndefined();
    expect(r.traces).toBe(3);
    const miss = traces.find((t) => t.cache === 'miss')!;
    expect(await one(`select status, status_code, cache, request_id, span_count, error_count from traces where trace_id = $1`, [miss.id])).toEqual({
      status: 'error', status_code: 500, cache: 'miss', request_id: miss.requestId, span_count: miss.spans.length, error_count: miss.errorCount,
    });
    expect(await one(`select count(*)::int as n from trace_spans where trace_id = $1`, [miss.id])).toEqual({ n: miss.spans.length });
    const llm = await one<{ step: string; depth: number; status: string; model: string }>(
      `select step, depth, status, attributes->>'gen_ai.request.model' as model from trace_spans where trace_id = $1 and step = 'llm'`, [miss.id]);
    expect(llm).toEqual({ step: 'llm', depth: 1, status: 'error', model: 'gpt-4o' });

    const again = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(again.traces).toBe(0);
    expect(await one('select count(*)::int as n from traces')).toEqual({ n: 3 });
  });

  it('anonymises traces when the user deletes their account', async () => {
    const uid = fixture.events[0]!.uid!;
    const f = fakeApi({
      users: [], usage: [], traces: [],
      audit: [{ id: 'a-del-2', occurredAt: '2026-12-03T00:00:00Z', action: 'account.delete', actor: { type: 'user', id: uid }, targetUid: uid, source: 'app', details: {} }],
    });
    await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(await one(`select count(*)::int as n from traces where uid = $1`, [uid])).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from trace_spans where attributes->>'user.id' = $1`, [uid])).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from traces where uid = 'deleted' and anonymized_at is not null`)).toEqual({ n: 2 });
  });

  it('treats a backend without /traces as not deployed yet, not as a failed sync', async () => {
    await query(`delete from sync_state where stream = 'traces'`);
    const f = fakeApi({ users: [], usage: [], audit: [] }); // no traces stream: 404
    const r = await syncWorldGuide(f.api, { actorType: 'system', actorName: 'test' });
    expect(r.error).toBeUndefined();
    expect(await one(`select last_error from sync_state where stream = 'traces'`)).toEqual({ last_error: TRACES_NOT_DEPLOYED });
  });

  it('sends reset-trial with the acting admin', async () => {
    const f = fakeApi({ users: [], usage: [], audit: [] });
    const res = await f.api.resetTrial('u 1', { id: 'admin-1', email: null }, 'ticket 42');
    expect(res.previousUsedDays).toEqual(['2026-11-30']);
    expect(f.calls.at(-1)).toBe('POST /adminApi/users/u%201/reset-trial');
  });
});
