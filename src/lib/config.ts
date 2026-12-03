// Typed view of the environment. Read lazily so tests and scripts can set process.env first.

const bool = (v: string | undefined, fallback = false) =>
  v === undefined || v === '' ? fallback : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());

const list = (v: string | undefined) =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

export const config = {
  get appUrl() {
    return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  },
  get secureCookies() {
    return this.appUrl.startsWith('https://');
  },
  get sessionSecret() {
    const s = process.env.SESSION_SECRET;
    if (!s || s.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
    return s;
  },
  get entra() {
    const tenantId = process.env.ENTRA_TENANT_ID ?? '';
    const clientId = process.env.ENTRA_CLIENT_ID ?? '';
    const clientSecret = process.env.ENTRA_CLIENT_SECRET ?? '';
    return {
      tenantId,
      clientId,
      clientSecret,
      configured: Boolean(tenantId && clientId && clientSecret),
      issuer: `https://login.microsoftonline.com/${tenantId}/v2.0`,
      redirectUri: `${this.appUrl}/auth/callback`,
    };
  },
  get bootstrapOwners() {
    return list(process.env.BOOTSTRAP_OWNER_EMAILS);
  },
  get allowJit() {
    return bool(process.env.ALLOW_JIT_SIGNIN);
  },
  get demoLogin() {
    return bool(process.env.DEMO_LOGIN);
  },
  get forcePrivacyMode() {
    return bool(process.env.FORCE_PRIVACY_MODE);
  },
  get worldGuide() {
    const url = (process.env.WORLD_GUIDE_ADMIN_API_URL ?? '').replace(/\/$/, '');
    const key = process.env.WORLD_GUIDE_ADMIN_API_KEY ?? '';
    return { url, key, configured: Boolean(url && key) };
  },
  get cronSecret() {
    return process.env.CRON_SECRET ?? '';
  },
};
