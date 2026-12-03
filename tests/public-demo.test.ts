import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './helpers';
import { closePool, one } from '@/lib/db';
import { config } from '@/lib/config';
import { metaFromHeaders } from '@/lib/request';
import { handleScim } from '@/lib/scim/handler';
import { createToken } from '@/lib/tokens';
import { resetPublicDemo } from '@/lib/demo-reset';
import { verifyAuditChain } from '@/lib/audit';

const saved = { ...process.env };
beforeAll(resetDb);
afterEach(() => {
  process.env = { ...saved };
});
afterAll(closePool);

describe('public demo mode', () => {
  it('forces demo sign-in and masking, and ignores Entra and World Guide settings', () => {
    Object.assign(process.env, {
      PUBLIC_DEMO: 'true', DEMO_LOGIN: 'false', FORCE_PRIVACY_MODE: 'false',
      ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c', ENTRA_CLIENT_SECRET: 's',
      WORLD_GUIDE_ADMIN_API_URL: 'https://example.test', WORLD_GUIDE_ADMIN_API_KEY: 'k',
    });
    expect(config.demoLogin).toBe(true);
    expect(config.forcePrivacyMode).toBe(true);
    expect(config.entra.configured).toBe(false);
    expect(config.worldGuide.configured).toBe(false);
  });

  it("doesn't keep visitors' IP addresses", () => {
    const h = new Headers({ 'x-forwarded-for': '203.0.113.9', 'user-agent': 'test' });
    expect(metaFromHeaders(h).ip).toBe('203.0.113.9');
    process.env.PUBLIC_DEMO = 'true';
    expect(metaFromHeaders(h)).toEqual({ ip: null, userAgent: 'test' });
  });

  it('turns SCIM off even with a valid token', async () => {
    const { token } = await createToken('scim', 'test', null);
    process.env.PUBLIC_DEMO = 'true';
    const res = await handleScim(new Request('https://x.test/scim/v2/Users', { headers: { authorization: `Bearer ${token}` } }), ['Users']);
    expect(res.status).toBe(403);
  });

  it('reset refuses without PUBLIC_DEMO, and otherwise rebuilds a fresh, valid dataset', async () => {
    await expect(resetPublicDemo()).rejects.toThrow(/PUBLIC_DEMO/);
    process.env.PUBLIC_DEMO = 'true';
    Object.assign(process.env, { NODE_ENV: 'production' });
    const r = await resetPublicDemo();
    expect(r.ok).toBe(true);
    const counts = await one<{ users: number; events: number; personas: number }>(
      `select (select count(*)::int from app_users) users, (select count(*)::int from usage_events) events,
              (select count(*)::int from admins where source = 'demo') personas`,
    );
    expect(counts).toMatchObject({ users: 52, personas: 3 });
    expect(counts!.events).toBeGreaterThan(5000);
    expect((await verifyAuditChain()).ok).toBe(true);
  });
});
