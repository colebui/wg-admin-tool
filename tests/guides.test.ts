import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, pool, query } from '@/lib/db';
import { byCity, manualGuides, totals } from '@/lib/guides';
import { insertAppAudit, insertTraces, upsertGuideBatches, type ApiGuideBatch, type ApiTrace } from '@/lib/worldguide';
import { insertUsageRows, type UsageRow } from '../scripts/usage-gen';

const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000);
const batch = (patch: Partial<ApiGuideBatch> = {}): ApiGuideBatch => ({
  id: 'spring', startedAt: '2026-12-01T10:00:00.000Z', endedAt: '2026-12-01T10:40:00.000Z', guides: 150, leftOut: 4, failed: 2, costUsd: 12, model: 'claude-sonnet-5-6', promptVersion: '4.4.1',
  cities: [{ city: 'Porto, Portugal', guides: 50 }, { city: 'Lisbon, Portugal', guides: 100 }], ...patch,
});
let n = 0;
const entry = (minutes: number, action: string, details: Record<string, unknown>) =>
  insertAppAudit(pool(), [{ id: `a${n++}`, occurredAt: minutesAgo(minutes).toISOString(), action, actor: { type: 'admin', id: 'admin-1' }, source: 'admin_api', details }]);
const call = (patch: Partial<UsageRow>): UsageRow => ({ uid: 'u1', at: minutesAgo(5), provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'place_content', cost: 0.01, ...patch });
const opening = (id: string, patch: Partial<ApiTrace>): ApiTrace => ({ id, occurredAt: minutesAgo(5).toISOString(), name: id, route: '/streamPlaceContent', status: 'ok', durationMs: 1000, cache: 'miss', milestones: { guideMs: 600 }, ...patch });

beforeEach(resetDb);
afterAll(closePool);

describe('guides made by hand', () => {
  it('are none to begin with', async () => {
    const m = await manualGuides();
    expect(m).toEqual({ batches: [], unreported: null, single: { guides: 0, replaced: 0, cost: 0, last_at: null }, opened: 0, liveText: null });
    expect(totals(m)).toEqual({ texts: 0, guides: 0, batchCost: 0, cost: 0, perText: null });
  });

  it('add up from batches and from the ones an admin had written one at a time', async () => {
    await upsertGuideBatches(pool(), [batch(), batch({ id: 'landmarks', endedAt: '2026-12-02T10:00:00.000Z', guides: 50, costUsd: 8, cities: [{ city: 'Lisbon, Portugal', guides: 50 }] })]);
    await entry(30, 'guide.write', { placeId: 'p1', replacing: true });
    await entry(20, 'guide.write', { placeId: 'p2', replacing: false });
    await insertUsageRows(pool(), [
      call({ uid: 'system', requestId: 'w1', cost: 0.1 }), call({ uid: 'system', requestId: 'w1', provider: 'elevenlabs', operation: 'tts', cost: 0.2 }),
      call({ uid: 'system', requestId: 'w1', provider: 'google', operation: 'place_details', cost: 0.02 }),
      // Neither a search in the background nor somebody's own guide belongs to them.
      call({ uid: 'system', requestId: 's1', operation: 'event_discovery', cost: 5 }), call({ requestId: 'g1', cost: 0.05 }), call({ requestId: 'g1', model: 'web-search', cost: 0.03 }), call({ requestId: 'g2', cost: 0.04 }),
      call({ requestId: 'g3', provider: 'openai', model: 'gpt-4o', cost: 0.004 }), // from before Claude wrote them
    ]);
    const m = await manualGuides();
    expect(m.batches.map((b) => b.id)).toEqual(['landmarks', 'spring']); // the latest first
    expect(m.single).toMatchObject({ guides: 2, replaced: 1, cost: expect.closeTo(0.32, 6), last_at: expect.any(Date) });
    expect(m.liveText).toBeCloseTo(0.06, 6); // each guide with its own searches: 0.08 and 0.04
    expect(totals(m)).toMatchObject({ texts: 200, guides: 202, batchCost: 20, cost: expect.closeTo(20.32, 6), perText: 0.1 });
    expect(byCity(m.batches)).toEqual([
      { full: 'Lisbon, Portugal', city: 'Lisbon', country: 'Portugal', guides: 150 }, { full: 'Porto, Portugal', city: 'Porto', country: 'Portugal', guides: 50 },
    ]);
  });

  it('count texts as soon as they are handed in, also before anyone says what they cost', async () => {
    await entry(60, 'guide.prepare', { count: 100 });
    await entry(59, 'guide.prepare', { count: 28 });
    let m = await manualGuides();
    expect(m.unreported).toEqual({ texts: 128, at: expect.any(Date) });
    expect(totals(m)).toMatchObject({ texts: 128, guides: 128, cost: 0, perText: null });

    // Now the batch says so itself, and the next one is on its way.
    await entry(58, 'guide.batch', { batch: 'spring', count: 128, costUsd: 9 });
    await upsertGuideBatches(pool(), [batch({ guides: 128, costUsd: 9 })]);
    expect((await manualGuides()).unreported).toBeNull();
    await entry(10, 'guide.prepare', { count: 100 });
    m = await manualGuides();
    expect(m.unreported?.texts).toBe(100);
    expect(totals(m)).toMatchObject({ texts: 228, guides: 228, cost: 9, perText: 9 / 128 });
  });

  it('are opened when someone is the first to read a text from a batch', async () => {
    await insertTraces(pool(), [
      opening('t1', {}), opening('t2', {}), // no model was asked, and a guide came
      opening('t3', { model: 'claude-sonnet-5-6' }), opening('t4', { cache: 'hit' }), opening('t5', { milestones: { guideMs: null } }),
      opening('t6', { route: '/writeAhead' }), // an admin's own, for a place that had a text
    ]);
    expect((await manualGuides()).opened).toBe(2);
  });

  it('keep two cities of the same name apart', () => {
    const cities = byCity([{ cities: [{ city: 'Athens, Greece', guides: 3 }, { city: 'Athens, United States', guides: 3 }, { city: 'Washington, D.C., United States', guides: 1 }, { city: 'Singapore', guides: 9 }] }]);
    expect(cities.map((c) => [c.city, c.country, c.guides])).toEqual([['Singapore', '', 9], ['Athens', 'Greece', 3], ['Athens', 'United States', 3], ['Washington', 'D.C., United States', 1]]);
  });

  it('are stored once, whatever a batch sends', async () => {
    expect(await upsertGuideBatches(pool(), [batch(), batch({ guides: 160, cities: [{ city: '', guides: 5 }, { city: 'Porto, Portugal', guides: 0 }, { city: 'Braga, Portugal', guides: 160 }] }), batch({ id: 'x', endedAt: 'soon' })])).toBe(2);
    expect(await query('select id, guides, left_out, failed, cost_usd, cities from guide_batches')).toEqual([
      { id: 'spring', guides: 160, left_out: 4, failed: 2, cost_usd: 12, cities: [{ city: 'Braga, Portugal', guides: 160 }] },
    ]);
  });
});
