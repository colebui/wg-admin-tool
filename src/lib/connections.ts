// Everything World Guide talks to, in one list, with what the console can measure about each.
//
// The list is written by hand: what a service is for, who calls it and which setting holds its key.
// Health is not. It comes from the paid calls, traces and sync state already in this database, so a
// service that starts failing shows up here by itself, and so does one nobody has described yet.
//
// This repository is public: names of settings only, never a value, an address or an account id.
import { one, query } from './db';
import { providerLabel } from './providers';

export type Caller = 'Phone' | 'Backend' | 'Dashboard' | 'Claude';

export interface Connection {
  id: string;
  name: string;
  usedFor: string;
  calledBy: Caller[];
  /** The setting that holds its key. Missing when there is none. */
  key?: string;
  /** 'free tier' costs nothing at World Guide's size, and would with a lot more use. */
  price: 'paid' | 'free' | 'free tier';
  /** Where its calls show up: a provider in usage_events, or hosts, a database or a step in traces. */
  provider?: string;
  hosts?: string[];
  db?: string;
  step?: string;
  /** Measured another way, see `connectionHealth`. */
  special?: 'postgres' | 'adminApi' | 'entra' | 'scim';
  /** Built but not switched on. */
  off?: string;
}

export const CONNECTION_GROUPS: { title: string; about: string; items: Connection[] }[] = [
  {
    title: 'Databases and storage',
    about: 'Where World Guide keeps things.',
    items: [
      { id: 'firestore', name: 'Cloud Firestore', usedFor: 'Saved guides, accounts and trial days, favorites, cost records, traces', calledBy: ['Phone', 'Backend'], price: 'free tier', db: 'firestore' },
      { id: 'firebase-storage', name: 'Firebase Storage', usedFor: 'Narration audio files', calledBy: ['Phone', 'Backend'], price: 'free tier', hosts: ['storage.googleapis.com'] },
      { id: 'postgres', name: 'Postgres', usedFor: 'This dashboard’s own database', calledBy: ['Dashboard'], price: 'free', key: 'DATABASE_URL', special: 'postgres' },
    ],
  },
  {
    title: 'AI',
    about: 'Writing and speaking the guides.',
    items: [
      { id: 'anthropic', name: 'Anthropic (Claude)', usedFor: 'Writes the guides, answers in the trip planner, finds local events', calledBy: ['Backend'], price: 'paid', key: 'ANTHROPIC_API_KEY', provider: 'anthropic', hosts: ['api.anthropic.com'] },
      { id: 'elevenlabs', name: 'ElevenLabs', usedFor: 'Narration for famous places', calledBy: ['Backend'], price: 'paid', key: 'ELEVENLABS_API_KEY', provider: 'elevenlabs', hosts: ['api.elevenlabs.io'] },
      { id: 'openai', name: 'OpenAI', usedFor: 'Narration for every other place', calledBy: ['Backend'], price: 'paid', key: 'OPENAI_API_KEY', provider: 'openai', hosts: ['api.openai.com'] },
    ],
  },
  {
    title: 'Maps and places',
    about: 'What is around, and how to get there.',
    items: [
      { id: 'google-places', name: 'Google Places', usedFor: 'Pins, search and the facts a guide starts from', calledBy: ['Phone', 'Backend'], price: 'paid', key: 'GOOGLE_API_KEY, googlePlacesKey', provider: 'google', hosts: ['places.googleapis.com'] },
      { id: 'google-routes', name: 'Google Routes', usedFor: 'Transit directions', calledBy: ['Phone'], price: 'paid', key: 'googlePlacesKey' },
      { id: 'mapkit', name: 'Apple MapKit', usedFor: 'The map itself, walking and driving directions, addresses', calledBy: ['Phone'], price: 'free' },
    ],
  },
  {
    title: 'Facts and photos',
    about: 'Free sources the guides are checked against.',
    items: [
      { id: 'wikipedia', name: 'Wikipedia', usedFor: 'Facts for a guide', calledBy: ['Backend'], price: 'free', hosts: ['en.wikipedia.org'] },
      { id: 'commons', name: 'Wikimedia Commons', usedFor: 'Photos in a guide', calledBy: ['Phone', 'Backend'], price: 'free', hosts: ['commons.wikimedia.org'] },
    ],
  },
  {
    title: 'Sign-in and security',
    about: 'Who gets in.',
    items: [
      { id: 'firebase-auth', name: 'Firebase Authentication', usedFor: 'Sign-in for people using the app: guest, Apple or email', calledBy: ['Phone', 'Backend'], price: 'free tier', step: 'auth' },
      { id: 'apple-sign-in', name: 'Sign in with Apple', usedFor: 'One of the ways to sign in to the app', calledBy: ['Phone'], price: 'free' },
      { id: 'app-check', name: 'Firebase App Check', usedFor: 'Proof that a request comes from the real app. Checked, not required yet', calledBy: ['Phone', 'Backend'], price: 'free' },
      { id: 'secret-manager', name: 'Google Secret Manager', usedFor: 'Holds the backend’s keys', calledBy: ['Backend'], price: 'free tier' },
      { id: 'entra', name: 'Microsoft Entra ID sign-in', usedFor: 'Sign-in for admins of this dashboard', calledBy: ['Dashboard'], price: 'free', key: 'ENTRA_CLIENT_SECRET', special: 'entra' },
      { id: 'entra-scim', name: 'Microsoft Entra ID provisioning', usedFor: 'Adds and removes admins (SCIM)', calledBy: ['Dashboard'], price: 'free', key: 'SCIM token, made in Settings', special: 'scim' },
    ],
  },
  {
    title: 'Running it',
    about: 'Between the app and this dashboard.',
    items: [
      { id: 'admin-api', name: 'World Guide admin API', usedFor: 'Where this dashboard gets users, spend, traces, trends, events and alert totals', calledBy: ['Dashboard'], price: 'free', key: 'WORLD_GUIDE_ADMIN_API_KEY', special: 'adminApi' },
      { id: 'vercel', name: 'Vercel', usedFor: 'Hosts the public demo of this dashboard', calledBy: ['Dashboard'], price: 'free tier', key: 'CRON_SECRET' },
      { id: 'github', name: 'GitHub', usedFor: 'The code of both projects, and the tests on every change', calledBy: ['Claude'], price: 'free tier' },
      { id: 'revenuecat', name: 'RevenueCat', usedFor: 'Subscriptions', calledBy: ['Phone', 'Backend'], price: 'free tier', key: 'REVENUECAT_WEBHOOK_SECRET', off: 'Built in, no account yet' },
    ],
  },
  {
    title: 'MCP connectors',
    about: 'Tools Claude used while building World Guide. The app, its backend and this dashboard use none.',
    items: [
      { id: 'mcp-elevenlabs', name: 'ElevenLabs connector', usedFor: 'Finding and sampling the narration voice, checking the credit balance', calledBy: ['Claude'], price: 'free' },
    ],
  },
];

export type HealthState = 'ok' | 'failing' | 'idle' | 'unmeasured' | 'off';

export interface Health {
  state: HealthState;
  /** Calls in the last 30 days, and how many of the last 7 days' calls failed. */
  calls: number;
  recent: number;
  recentErrors: number;
  p50: number | null;
  cost: number | null;
  lastAt: Date | null;
  note?: string;
}

/** More than this share of the last week's calls failing turns a service red. */
const FAILING = 0.1;

interface Seen {
  key: string;
  calls: number;
  recent: number;
  recent_errors: number;
  p50: number | null;
  last_at: Date;
}

const blank: Health = { state: 'unmeasured', calls: 0, recent: 0, recentErrors: 0, p50: null, cost: null, lastAt: null };

/** Merges the ways a service was seen: calls from traces when there are any, cost from paid calls. */
function healthOf(spans: Seen[], paid?: { calls: number; cost: number; last_at: Date }): Health {
  if (!spans.length && !paid) return { ...blank, state: 'idle' };
  const calls = spans.reduce((a, s) => a + s.calls, 0) || paid?.calls || 0;
  const recent = spans.reduce((a, s) => a + s.recent, 0);
  const recentErrors = spans.reduce((a, s) => a + s.recent_errors, 0);
  const main = [...spans].sort((a, b) => b.calls - a.calls)[0];
  const last = [...spans.map((s) => s.last_at), ...(paid ? [paid.last_at] : [])].reduce((a, b) => (a > b ? a : b));
  return { state: recent && recentErrors / recent > FAILING ? 'failing' : 'ok', calls, recent, recentErrors, p50: main?.p50 ?? null, cost: paid?.cost ?? null, lastAt: last };
}

export interface ConnectionRow extends Connection {
  health: Health;
}

export async function connections(): Promise<{ groups: { title: string; about: string; items: ConnectionRow[] }[]; found: ConnectionRow[] }> {
  const [paid, seen, pg, sync, sso, scim] = await Promise.all([
    query<{ provider: string; calls: number; cost: number; last_at: Date }>(
      `select provider, sum(greatest(requests, 1))::int as calls, sum(cost_usd)::float8 as cost, max(occurred_at) as last_at
         from usage_events where occurred_at >= now() - interval '30 days' group by provider`,
    ),
    // A call is one span that names a host, a database, or the sign-in step.
    query<Seen & { kind: 'host' | 'db' | 'step' }>(
      `select x.kind, x.key, count(*)::int as calls, count(*) filter (where x.recent)::int as recent,
              count(*) filter (where x.recent and x.failed)::int as recent_errors,
              percentile_cont(0.5) within group (order by x.ms) filter (where not x.failed) as p50, max(x.at) as last_at
         from (
           select case when s.attributes ? 'server.address' then 'host' when s.attributes ? 'db.system.name' then 'db' else 'step' end as kind,
                  coalesce(s.attributes->>'server.address', s.attributes->>'db.system.name', s.step) as key,
                  s.status = 'error' as failed, s.duration_ms as ms, t.occurred_at as at, t.occurred_at >= now() - interval '7 days' as recent
             from trace_spans s join traces t using (trace_id)
            where t.occurred_at >= now() - interval '30 days'
              and (s.attributes ? 'server.address' or s.attributes ? 'db.system.name' or (s.step = 'auth' and s.depth = 1))
         ) x group by 1, 2`,
    ),
    one<{ size: number; users: number }>(`select pg_database_size(current_database()) as size, (select count(*) from app_users)::int as users`),
    one<{ last_at: Date | null; failing: number }>(
      `select max(last_ok_at) as last_at, count(*) filter (where last_error is not null and (last_ok_at is null or last_run_at > last_ok_at) and last_error not like 'Not in the deployed%')::int as failing
         from sync_state`,
    ),
    one<{ last_at: Date | null; calls: number }>(
      `select max(occurred_at) as last_at, count(*)::int as calls from audit_log
        where action = 'auth.login' and outcome = 'success' and details->>'method' = 'entra_oidc'`,
    ),
    one<{ last_at: Date | null; tokens: number }>(`select max(last_used_at) as last_at, count(*) filter (where revoked_at is null)::int as tokens from api_tokens where kind = 'scim'`),
  ]);

  const usedHosts = new Set<string>();
  const usedProviders = new Set<string>();
  const seenAs = (kind: string, keys: string[]) => seen.filter((s) => s.kind === kind && keys.includes(s.key));

  const measure = (c: Connection): Health => {
    if (c.off) return { ...blank, state: 'off', note: c.off };
    if (c.special === 'postgres') return { ...blank, state: 'ok', lastAt: new Date(), note: `${Math.round((pg?.size ?? 0) / 1_048_576)} MB` };
    if (c.special === 'adminApi') return sync?.last_at ? { ...blank, state: sync.failing ? 'failing' : 'ok', lastAt: sync.last_at, note: sync.failing ? 'The last sync had an error. See Settings' : undefined } : { ...blank, state: 'idle' };
    if (c.special === 'entra') return sso?.last_at ? { ...blank, state: 'ok', calls: sso.calls, lastAt: sso.last_at } : { ...blank, state: 'idle' };
    if (c.special === 'scim') return scim?.last_at ? { ...blank, state: 'ok', lastAt: scim.last_at } : { ...blank, state: 'idle' };
    if (!c.provider && !c.hosts && !c.db && !c.step) return blank;
    c.hosts?.forEach((h) => usedHosts.add(h));
    if (c.provider) usedProviders.add(c.provider);
    const spans = [...seenAs('host', c.hosts ?? []), ...seenAs('db', c.db ? [c.db] : []), ...seenAs('step', c.step ? [c.step] : [])];
    return healthOf(spans, paid.find((p) => p.provider === c.provider));
  };

  const groups = CONNECTION_GROUPS.map((g) => ({ ...g, items: g.items.map((c) => ({ ...c, health: measure(c) })) }));
  // Anything that was called but isn't in the list above: shown as found, so nothing stays hidden.
  const found: ConnectionRow[] = [
    ...paid.filter((p) => !usedProviders.has(p.provider)).map((p) => ({ id: `provider-${p.provider}`, name: providerLabel(p.provider), usedFor: 'Seen in paid calls, not described yet', calledBy: ['Backend' as const], price: 'paid' as const, provider: p.provider, health: healthOf([], p) })),
    ...seen.filter((s) => s.kind === 'host' && !usedHosts.has(s.key)).map((s) => ({ id: `host-${s.key}`, name: s.key, usedFor: 'Seen in traces, not described yet', calledBy: ['Backend' as const], price: 'free' as const, hosts: [s.key], health: healthOf([s]) })),
  ];
  return { groups, found };
}
