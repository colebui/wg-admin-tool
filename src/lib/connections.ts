// Everything World Guide talks to, in one list, with what the console can measure about each.
//
// The list is written by hand: what a service is for, who calls it and which setting holds its key.
// Health is not. It comes from the paid calls, traces and sync state already in this database, so a
// service that starts failing shows up here by itself, and so does one nobody has described yet.
//
// This repository is public: names of settings only, never a value, an address or an account id.
import type { Cached } from './cache';
import { one, query } from './db';
import { date } from './format';
import { providerLabel } from './providers';
import { windows } from './spend';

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
  /** Where its calls show up: a provider in usage_events (or only some of its models), or hosts, a database or a step in traces. */
  provider?: string;
  models?: string[];
  hosts?: string[];
  db?: string;
  step?: string;
  /** Measured another way, see `measure` below. */
  special?: 'postgres' | 'backend' | 'adminApi' | 'entra' | 'scim' | 'appCheck';
  /** Built but not switched on. */
  off?: string;
}

export const CONNECTION_GROUPS: { title: string; about: string; items: Connection[] }[] = [
  {
    title: 'Databases and storage',
    about: 'Where World Guide keeps things.',
    items: [
      { id: 'firestore', name: 'Cloud Firestore', usedFor: 'Saved guides, accounts and trial days, favorites, hot places and events, cost records, traces', calledBy: ['Phone', 'Backend'], price: 'free tier', db: 'firestore' },
      { id: 'firebase-storage', name: 'Firebase Storage', usedFor: 'Narration audio files', calledBy: ['Phone', 'Backend'], price: 'free tier', hosts: ['storage.googleapis.com'] },
      { id: 'postgres', name: 'Postgres', usedFor: 'This dashboard’s own database', calledBy: ['Dashboard'], price: 'free', key: 'DATABASE_URL', special: 'postgres' },
      { id: 'neon', name: 'Neon', usedFor: 'Postgres for the public demo of this dashboard. Only made-up data', calledBy: ['Dashboard'], price: 'free tier', key: 'DATABASE_URL' },
    ],
  },
  {
    title: 'AI',
    about: 'Writing and speaking the guides, and looking things up.',
    items: [
      { id: 'anthropic', name: 'Anthropic (Claude)', usedFor: 'Writes the guides, answers in the trip planner, reads the web for guides, events and trends', calledBy: ['Backend'], price: 'paid', key: 'ANTHROPIC_API_KEY', provider: 'anthropic', hosts: ['api.anthropic.com'] },
      { id: 'web-search', name: 'Claude web search', usedFor: 'Finds events on venue sites and local listings, what the press says about places on the rise, and what young people know a place from', calledBy: ['Backend'], price: 'paid', key: 'ANTHROPIC_API_KEY', provider: 'anthropic', models: ['web-search'] },
      { id: 'elevenlabs', name: 'ElevenLabs', usedFor: 'Narration for famous places', calledBy: ['Backend'], price: 'paid', key: 'ELEVENLABS_API_KEY', provider: 'elevenlabs', hosts: ['api.elevenlabs.io'] },
      { id: 'openai', name: 'OpenAI', usedFor: 'Narration for every other place', calledBy: ['Backend'], price: 'paid', key: 'OPENAI_API_KEY', provider: 'openai', hosts: ['api.openai.com'] },
    ],
  },
  {
    title: 'Maps and places',
    about: 'What is around, and how to get there.',
    items: [
      { id: 'google-places', name: 'Google Places', usedFor: 'Pins, search, Walk mode, the facts a guide starts from, and matching trending places and venues to the map', calledBy: ['Backend'], price: 'paid', key: 'GOOGLE_API_KEY', provider: 'google', hosts: ['places.googleapis.com'] },
      { id: 'google-routes', name: 'Google Routes', usedFor: 'Transit directions', calledBy: ['Backend'], price: 'paid', key: 'GOOGLE_API_KEY', provider: 'google', models: ['routes-essentials'], hosts: ['routes.googleapis.com'] },
      { id: 'mapkit', name: 'Apple MapKit', usedFor: 'The map itself, walking and driving directions, addresses', calledBy: ['Phone'], price: 'free' },
    ],
  },
  {
    title: 'Facts and photos',
    about: 'Free sources behind the guides and the hot meter.',
    items: [
      { id: 'wikipedia', name: 'Wikipedia', usedFor: 'Facts and pictures for a guide, and how many people read about a place each day, for the hot meter', calledBy: ['Backend'], price: 'free', hosts: ['en.wikipedia.org'] },
      { id: 'commons', name: 'Wikimedia Commons', usedFor: 'Photos taken near a place without an article, and the photo files themselves', calledBy: ['Phone', 'Backend'], price: 'free', hosts: ['commons.wikimedia.org'] },
    ],
  },
  {
    title: 'Sign-in and security',
    about: 'Who gets in.',
    items: [
      { id: 'firebase-auth', name: 'Firebase Authentication', usedFor: 'Sign-in for people using the app: guest, Apple or email', calledBy: ['Phone', 'Backend'], price: 'free tier', step: 'auth' },
      { id: 'apple-sign-in', name: 'Sign in with Apple', usedFor: 'One of the ways to sign in to the app', calledBy: ['Phone'], price: 'free' },
      { id: 'app-check', name: 'Firebase App Check', usedFor: 'Apple’s word that a request comes from the real app on a real iPhone. Checked, not required yet', calledBy: ['Phone', 'Backend'], price: 'free', special: 'appCheck' },
      { id: 'device-check', name: 'Apple DeviceCheck', usedFor: 'A mark on an iPhone that has had its free days, so that they don’t start over after an account is deleted', calledBy: ['Phone', 'Backend'], price: 'free', key: 'DEVICECHECK_KEY', off: 'Built in, needs a key from Apple' },
      { id: 'data-centers', name: 'Address lists of Amazon, Google, Oracle and DigitalOcean', usedFor: 'Which network addresses belong to a data center, where bots run and people don’t. For the risk score', calledBy: ['Backend'], price: 'free' },
      { id: 'secret-manager', name: 'Google Secret Manager', usedFor: 'Holds the backend’s keys', calledBy: ['Backend'], price: 'free tier' },
      { id: 'entra', name: 'Microsoft Entra ID sign-in', usedFor: 'Sign-in for admins of this dashboard', calledBy: ['Dashboard'], price: 'free', key: 'ENTRA_CLIENT_SECRET', special: 'entra' },
      { id: 'entra-scim', name: 'Microsoft Entra ID provisioning', usedFor: 'Adds and removes admins (SCIM)', calledBy: ['Dashboard'], price: 'free', key: 'SCIM token, made in Settings', special: 'scim' },
    ],
  },
  {
    title: 'Running it',
    about: 'Between the app and this dashboard.',
    items: [
      { id: 'backend', name: 'World Guide backend', usedFor: 'Firebase Cloud Functions. Everything the app asks for: guides, the trip planner, pins, search, Walk mode', calledBy: ['Phone'], price: 'free tier', special: 'backend' },
      { id: 'cloud-scheduler', name: 'Google Cloud Scheduler', usedFor: 'A timer that calls the backend every ten minutes, so that it’s awake when someone opens the app', calledBy: ['Backend'], price: 'free tier' },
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

interface Paid {
  provider: string;
  model: string;
  calls: number;
  cost: number;
  last_at: Date;
}

const latest = (dates: Date[]) => dates.reduce((a, b) => (a > b ? a : b));

const blank: Health = { state: 'unmeasured', calls: 0, recent: 0, recentErrors: 0, p50: null, cost: null, lastAt: null };

/** Merges the ways a service was seen: calls from traces and from paid calls (some leave only one of the two), cost from paid calls. */
function healthOf(spans: Seen[], paid: Paid[]): Health {
  if (!spans.length && !paid.length) return { ...blank, state: 'idle' };
  const calls = Math.max(spans.reduce((a, s) => a + s.calls, 0), paid.reduce((a, p) => a + p.calls, 0));
  const recent = spans.reduce((a, s) => a + s.recent, 0);
  const recentErrors = spans.reduce((a, s) => a + s.recent_errors, 0);
  const main = [...spans].sort((a, b) => b.calls - a.calls)[0];
  return {
    state: recent && recentErrors / recent > FAILING ? 'failing' : 'ok', calls, recent, recentErrors, p50: main?.p50 ?? null,
    cost: paid.length ? paid.reduce((a, p) => a + p.cost, 0) : null, lastAt: latest([...spans, ...paid].map((x) => x.last_at)),
  };
}

export interface ConnectionRow extends Connection {
  health: Health;
}

/** What the traces, paid calls and syncs say. Everything in it raises data_version when it changes, so it can be kept until then. */
function measured() {
  const { start } = windows(30);
  const week = windows(7).start;
  return Promise.all([
    query<Paid>(
      `select provider, model, sum(greatest(requests, 1))::int as calls, sum(cost_usd)::float8 as cost, max(occurred_at) as last_at
         from usage_events where occurred_at >= $1 group by provider, model`,
      [start],
    ),
    // A call is one span that names a host, a database, or the sign-in step.
    query<Seen & { kind: 'host' | 'db' | 'step' }>(
      `select x.kind, x.key, count(*)::int as calls, count(*) filter (where x.recent)::int as recent,
              count(*) filter (where x.recent and x.failed)::int as recent_errors,
              percentile_cont(0.5) within group (order by x.ms) filter (where not x.failed) as p50, max(x.at) as last_at
         from (
           select case when s.attributes ? 'server.address' then 'host' when s.attributes ? 'db.system.name' then 'db' else 'step' end as kind,
                  coalesce(s.attributes->>'server.address', s.attributes->>'db.system.name', s.step) as key,
                  s.status = 'error' as failed, s.duration_ms as ms, t.occurred_at as at, t.occurred_at >= $2 as recent
             from trace_spans s join traces t using (trace_id)
            where t.occurred_at >= $1
              and (s.attributes ? 'server.address' or s.attributes ? 'db.system.name' or (s.step = 'auth' and s.depth = 1))
         ) x group by 1, 2`,
      [start, week],
    ),
    // How many requests came with Apple's word for the app (wg.app_check on the sign-in check).
    one<{ calls: number; week: number; valid: number; last_at: Date | null }>(
      `select count(*)::int as calls, count(*) filter (where recent)::int as week, count(*) filter (where recent and result = 'valid')::int as valid, max(at) as last_at
         from (select s.attributes->>'wg.app_check' as result, t.occurred_at as at, t.occurred_at >= $2 as recent
                 from trace_spans s join traces t using (trace_id)
                where t.occurred_at >= $1 and s.step = 'auth' and s.depth = 1 and s.attributes ? 'wg.app_check') x`,
      [start, week],
    ),
    // The backend itself: every request that reached it.
    query<Seen>(
      `select 'backend' as key, count(*)::int as calls, count(*) filter (where recent)::int as recent, count(*) filter (where recent and status = 'error')::int as recent_errors,
              percentile_cont(0.5) within group (order by duration_ms) filter (where status = 'ok') as p50, max(occurred_at) as last_at
         from (select status, duration_ms, occurred_at, occurred_at >= $2 as recent from traces where occurred_at >= $1) x
       having count(*) > 0`,
      [start, week],
    ),
    one<{ size: number }>(`select pg_database_size(current_database()) as size`),
    one<{ last_at: Date | null; failing: number }>(
      `select max(last_ok_at) as last_at, count(*) filter (where last_error is not null and (last_ok_at is null or last_run_at > last_ok_at) and last_error not like 'Not in the deployed%')::int as failing
         from sync_state`,
    ),
  ]);
}

/** A sync that nobody starts anymore leaves no error behind. After this long without one, something is wrong. */
const SYNC_STOPPED_MS = 86_400_000;

/** `cached` keeps what is counted from traces and paid calls. Sign-ins and SCIM aren't part of the data, so they are asked every time. */
export async function connections(cached: Cached): Promise<{ groups: { title: string; about: string; items: ConnectionRow[] }[]; found: ConnectionRow[] }> {
  const { start } = windows(30);
  const [[paid, seen, app, backend, pg, sync], sso, scim] = await Promise.all([
    cached('connections', measured),
    one<{ last_at: Date | null; calls: number }>(
      `select max(occurred_at) as last_at, count(*)::int as calls from audit_log
        where action = 'auth.login' and outcome = 'success' and details->>'method' = 'entra_oidc' and occurred_at >= $1`,
      [start],
    ),
    one<{ last_at: Date | null }>(`select max(last_used_at) as last_at from api_tokens where kind = 'scim' and last_used_at >= $1`, [start]),
  ]);

  const usedHosts = new Set<string>();
  const usedProviders = new Set<string>();
  // A model listed as a connection of its own doesn't count toward its provider's as well.
  const ownModels = new Set(CONNECTION_GROUPS.flatMap((g) => g.items.flatMap((c) => c.models ?? [])));
  const paidFor = (c: Connection) => paid.filter((p) => p.provider === c.provider && (c.models ? c.models.includes(p.model) : !ownModels.has(p.model)));
  const seenAs = (kind: string, keys: string[]) => seen.filter((s) => s.kind === kind && keys.includes(s.key));

  const measure = (c: Connection): Health => {
    if (c.off) return { ...blank, state: 'off', note: c.off };
    if (c.special === 'postgres') return { ...blank, state: 'ok', lastAt: new Date(), note: `${Math.round((pg?.size ?? 0) / 1_048_576)} MB` };
    if (c.special === 'backend') return healthOf(backend, []);
    if (c.special === 'adminApi') {
      if (!sync?.last_at) return { ...blank, state: 'idle' };
      const stopped = Date.now() - sync.last_at.getTime() > SYNC_STOPPED_MS;
      return { ...blank, state: sync.failing || stopped ? 'failing' : 'ok', lastAt: sync.last_at, note: sync.failing ? 'The last sync had an error. See Settings' : stopped ? `No sync since ${date(sync.last_at)}. See Settings` : undefined };
    }
    if (c.special === 'entra') return sso?.last_at ? { ...blank, state: 'ok', calls: sso.calls, lastAt: sso.last_at } : { ...blank, state: 'idle' };
    if (c.special === 'appCheck') {
      if (!app?.last_at) return blank;
      // Requests without it are answered too, so nothing else shows that it doesn't work.
      if (app.week && !app.valid) return { ...blank, state: 'failing', lastAt: app.last_at, note: 'No request had it this week. Is the app registered for it in Firebase?' };
      return { ...blank, state: 'ok', calls: app.calls, lastAt: app.last_at, note: app.week ? `${Math.floor((app.valid / app.week) * 1000) / 10}% of this week’s came from the app` : undefined };
    }
    if (c.special === 'scim') return scim?.last_at ? { ...blank, state: 'ok', lastAt: scim.last_at } : { ...blank, state: 'idle' };
    if (!c.provider && !c.hosts && !c.db && !c.step) return blank;
    c.hosts?.forEach((h) => usedHosts.add(h));
    if (c.provider) usedProviders.add(c.provider);
    const spans = [...seenAs('host', c.hosts ?? []), ...seenAs('db', c.db ? [c.db] : []), ...seenAs('step', c.step ? [c.step] : [])];
    return healthOf(spans, paidFor(c));
  };

  const groups = CONNECTION_GROUPS.map((g) => ({ ...g, items: g.items.map((c) => ({ ...c, health: measure(c) })) }));
  // Anything that was called but isn't in the list above: shown as found, so nothing stays hidden.
  const newProviders = [...new Set(paid.map((p) => p.provider))].filter((p) => !usedProviders.has(p));
  const found: ConnectionRow[] = [
    ...newProviders.map((provider) => ({ id: `provider-${provider}`, name: providerLabel(provider), usedFor: 'Seen in paid calls, not described yet', calledBy: ['Backend' as const], price: 'paid' as const, provider, health: healthOf([], paid.filter((p) => p.provider === provider)) })),
    ...seen.filter((s) => s.kind === 'host' && !usedHosts.has(s.key)).map((s) => ({ id: `host-${s.key}`, name: s.key, usedFor: 'Seen in traces, not described yet', calledBy: ['Backend' as const], price: 'free' as const, hosts: [s.key], health: healthOf([s], []) })),
  ];
  return { groups, found };
}
