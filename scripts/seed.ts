// Seeds a realistic demo dataset: admins + Entra-style groups, ~100 World Guide users,
// 90 days of usage priced with the backend's real price table, app audit events, traces,
// trending places, events, walking alerts, everyone's tokens and risk scores, a hundred guests who
// only looked around, the steps new people took in the app, and a console audit history. Every
// person, venue and number is fictional.
import './env';
import { changeData, pool, closePool } from '../src/lib/db';
import { recordAudit } from '../src/lib/audit';
import { setSetting, type Plan } from '../src/lib/settings';
import { forgetOldTraces, STREAMS, upsertGuideBatches } from '../src/lib/worldguide';
import { createToken } from '../src/lib/tokens';
import { DEMO_LIMITS, NEARLY } from '../src/lib/limits';
import { createHash, randomUUID } from 'node:crypto';
import { ADMINS, FIRST, LAST } from './demo-people';
import { seedDiscover } from './discover-gen';
import { generateUsage, helpers, insertUsageRows, price, rng, type UsageRow, type UsageUser } from './usage-gen';
import { isMain } from './main';
import { makeGuests, seedJourneys, type Newcomer } from './journey-gen';
import { makeBots, samePerson, seedRisks } from './risk-gen';
import { RAISED, seedStandings, seedTokens, spendTokens } from './token-gen';
import { AHEAD_DAYS, FAST_DAYS, seedDemoTraces } from './trace-gen';

const rand = rng(20261203);
const { between, int, pick } = helpers(rand);

/** Guides made by hand: two batches, written ahead of time and handed in one after the other. */
const BATCHES = [
  {
    id: 'first-cities', leftOut: 9, failed: 4, minutes: 26, cities: {
      'Lisbon, Portugal': 31, 'Mexico City, Mexico': 28, 'Tokyo, Japan': 26, 'London, United Kingdom': 24, 'San Francisco, United States': 21, 'New York, United States': 20,
      'Porto, Portugal': 16, 'Kyoto, Japan': 14, 'Edinburgh, United Kingdom': 12, 'Oaxaca, Mexico': 11, 'Chicago, United States': 10, 'Osaka, Japan': 8,
      'Bath, United Kingdom': 6, 'Sintra, Portugal': 5, 'Puebla, Mexico': 4,
    },
  },
  { id: 'landmarks', leftOut: 1, failed: 0, minutes: 4, cities: { 'Tokyo, Japan': 6, 'London, United Kingdom': 6, 'New York, United States': 5, 'Mexico City, Mexico': 4, 'Lisbon, Portugal': 3 } },
];

/** With this weight someone asks for about as many guides as their plan pays for. Without one, that's within their free days. */
const PLAN_WEIGHT: Record<Plan, number> = { free: 1, plus: 0.14, pro: 0.28 };
const FREE_DAYS = 5;

const DOMAINS = ['mail.example', 'post.example', 'inbox.example', 'letters.example', 'home.example'];

export async function seedDemo({ log = console.log } = {}) {
  const db = pool();
  // Any real data at all, and this isn't a database for made-up people. Looked up and marked in one go, so that no
  // page of a sync that is still running gets in between.
  const empty = await changeData(async (tx) => {
    for (const table of ['admins', ...Object.values(STREAMS).map((s) => s.table)]) {
      if ((await tx.query(`select 1 from ${table} limit 1`)).rowCount) return false;
    }
    // Demo personas can only sign in to a database with this mark (src/lib/demo-login.ts).
    await setSetting('demo_data', true, tx);
    return true;
  });
  if (!empty) {
    log('Nothing was added: this database already has data, and made-up people don’t belong next to it. The demo dataset goes into an empty database (docs/SETUP.md).');
    return;
  }

  // ---------- Console admins ----------
  const adminIds: Record<string, string> = {};
  for (const a of ADMINS) {
    const [given, family] = a.name;
    const upn = `${given.toLowerCase()}.${family.toLowerCase()}@contoso-travel.example`;
    const r = await db.query<{ id: string }>(
      `insert into admins (external_id, user_name, display_name, given_name, family_name, email, title, active, role, source, last_login_at, created_at)
       values ($1,$2,$3,$4,$5,$2,$6,$7,$8,$9,$10, now() - interval '60 days') returning id`,
      [randomUUID(), upn, `${given} ${family}`, given, family, a.title, !('inactive' in a), a.role, a.source,
        a.source === 'demo' || rand() > 0.3 ? new Date(Date.now() - int(1, 72) * 3600_000) : null],
    );
    adminIds[a.key] = r.rows[0]!.id;
  }
  const groups = [
    { name: 'WG-Console-Owners', role: 'owner', members: ['a1'] },
    { name: 'WG-Console-Editors', role: 'editor', members: ['a2', 'a4'] },
    { name: 'WG-Console-Viewers', role: 'viewer', members: ['a3'] },
    { name: 'All-Staff', role: null, members: ['a1', 'a2', 'a3', 'a4', 'a5'] },
  ] as const;
  for (const g of groups) {
    const r = await db.query<{ id: string }>(
      `insert into admin_groups (external_id, display_name, role) values ($1,$2,$3) returning id`,
      [randomUUID(), g.name, g.role],
    );
    for (const m of g.members) await db.query('insert into admin_group_members values ($1,$2)', [r.rows[0]!.id, adminIds[m]]);
  }
  const scim = await createToken('scim', 'Entra ID provisioning', adminIds.owner!);
  log(`SCIM token for local testing (shown once): ${scim.token}`);

  // ---------- World Guide app users ----------
  const users: (Newcomer & UsageUser)[] = [];
  const now = Date.now();
  for (let i = 0; i < 96; i++) {
    const uid = Array.from({ length: 28 }, () => pick('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.split(''))).join('');
    const guest = rand() < 0.3;
    const plan: Plan = guest || rand() < 0.5 ? 'free' : rand() < 0.4 ? 'pro' : 'plus';
    // Most people use some of what their plan pays for, and a few want more than that.
    const wants = rand() < 0.12 ? between(1.3, 1.8) : between(0.2, 1.1);
    users.push({ uid, plan, guest, joined: int(1, 120), usedDays: [], weight: PLAN_WEIGHT[plan] * wants, ...(plan === 'free' ? { days: FREE_DAYS, premiumShare: 0.12 } : { premiumShare: 0.45 }) });
  }

  // ---------- 90 days of usage, as far as everyone's tokens go ----------
  const deleted = users.find((u) => u.plan === 'free' && !u.guest && u.joined > 10 && u.joined < 60)!;
  const others = users.filter((u) => u !== deleted);
  const { bots, rows: wanted } = makeBots(generateUsage(users, rand, { now, aheadFrom: now - AHEAD_DAYS * 86_400_000 }), others, now);
  const people = samePerson(others.filter((u) => !bots.some((b) => b.uid === u.uid)));
  const taken = new Set([deleted.uid, ...bots.map((b) => b.uid)]);
  const spent = spendTokens(wanted, users, now, { people, usual: users.filter((u) => !taken.has(u.uid)) });
  const usage = await insertUsageRows(db, spent.rows);
  log(`seeded ${usage} usage events for ${users.length} app users`);

  // A free day is one with a guide. The accounts of one person have the same ones.
  for (const [i, u] of users.entries()) {
    const same = people.find((uids) => uids.includes(u.uid));
    const guideDays = spent.rows.filter((r) => (same ?? [u.uid]).includes(r.uid)).map((r) => r.at.toISOString().slice(0, 10));
    if (u.plan === 'free') u.usedDays = [...new Set(guideDays)].sort().slice(0, FREE_DAYS);
    const [first, last] = [pick(FIRST), pick(LAST)];
    await db.query(
      `insert into app_users (uid, email, display_name, providers, is_anonymous, plan, used_days, person, created_at, last_sign_in_at)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [u.uid, u.guest ? null : `${first.toLowerCase()}.${last.toLowerCase()}${int(1, 99)}@${pick(DOMAINS)}`,
        u.guest ? null : i === 5 ? `${first} 🌊` : `${first} ${last}`, u.guest ? [] : [pick(['apple.com', 'apple.com', 'google.com'])], u.guest,
        u.plan, u.usedDays, same ? createHash('sha256').update(same[0]!).digest('hex') : null, new Date(now - u.joined * 86_400_000), new Date(now - int(0, 10) * 86_400_000)],
    );
  }

  // ---------- World Guide's own audit trail ----------
  const byJordan = { type: 'admin', id: adminIds.editor!, email: 'jordan.patel@contoso-travel.example' };
  const revenuecat = { type: 'system', id: 'revenuecat' };
  const store = { store: 'APP_STORE', environment: 'PRODUCTION' };
  const reason = 'Tries out new cities for us';
  const ago = (at: Date) => (now - at.getTime()) / 86_400_000;
  const appAudit = [
    ...users.filter((u) => u.plan !== 'free').slice(0, 6).map((u) => ({
      action: 'subscription.update', actor: revenuecat, uid: u.uid, source: 'revenuecat',
      details: { eventType: 'INITIAL_PURCHASE', active: true, productId: `worldguide.${u.plan}.monthly`, ...store }, ago: int(0, Math.min(80, u.joined)),
    })),
    ...spent.bought.map(({ uid, at, product, tokens }) => ({ action: 'tokens.buy', actor: revenuecat, uid, source: 'revenuecat', details: { productId: product, tokens, ...store }, ago: ago(at) })),
    ...users.filter((u) => u.plan === 'free').slice(0, 3).map((u) => ({
      action: 'trial.reset', actor: byJordan, uid: u.uid,
      source: 'admin_api', details: { previousUsedDays: ['2026-11-02', '2026-11-04', '2026-11-05', '2026-11-08', '2026-11-09'], reason: 'Support ticket' }, ago: int(3, 40),
    })),
    { action: 'tokens.limit', actor: byJordan, uid: spent.raised.uid, source: 'admin_api', details: { limitUsd: RAISED.tokens / 100, previousLimitUsd: null, reason }, ago: RAISED.daysAgo },
    { action: 'account.delete', actor: { type: 'user', id: deleted.uid }, uid: deleted.uid, source: 'app', details: { listsDeleted: 2, usageRowsAnonymized: 0 }, ago: 2 },
  ];
  for (const e of appAudit) {
    await db.query(
      `insert into app_audit_events (id, occurred_at, action, actor_type, actor_id, actor_email, target_uid, source, details)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [randomUUID(), new Date(now - e.ago * 86_400_000), e.action, e.actor.type, e.actor.id, 'email' in e.actor ? e.actor.email : null, e.uid, e.source, e.details],
    );
  }
  const anonymized = await db.query(`update usage_events set uid = 'deleted', anonymized_at = now() where uid = $1`, [deleted.uid]);
  await db.query(`update app_users set email = null, display_name = null, auth_deleted = true where uid = $1`, [deleted.uid]);
  await db.query(`update app_audit_events set details = details || jsonb_build_object('usageRowsAnonymized', $2::int) where target_uid = $1 and action = 'account.delete'`, [deleted.uid, anonymized.rowCount]);

  // ---------- 60 days of OpenTelemetry traces, matching the usage above (tracing "shipped" later) ----------
  const traceCount = await seedDemoTraces(db, { now });
  log(`seeded ${traceCount} traces`);

  // ---------- Trending places, events, walking alerts, jobs and timings ----------
  const discover = await seedDiscover(db, { now });
  await setSetting('elevenlabs_credits', { monthly: 500_000, resetDay: 9 }, db);
  log(`seeded ${discover.places} trending places, ${discover.events} events and ${discover.jobs} job runs`);

  // ---------- What everyone's tokens went to, from all of the above, and then what every sync does ----------
  log(`seeded ${await seedTokens(db, spent, now)} months of tokens and ${await seedRisks(db, bots, { now })} risk scores`);
  await forgetOldTraces(db);

  // ---------- Guests who only looked around, and what everyone new does in the app ----------
  const guests = makeGuests(now);
  await db.query(
    `insert into app_users (uid, is_anonymous, plan, used_days, created_at, last_sign_in_at)
     select uid, true, 'free', array(select jsonb_array_elements_text(days)), at, at from unnest($1::text[], $2::jsonb[], $3::timestamptz[]) as g(uid, days, at)`,
    [guests.map((g) => g.uid), guests.map((g) => JSON.stringify(g.usedDays)), guests.map((g) => new Date(now - g.joined * 86_400_000))],
  );
  await seedStandings(db, spent.purses, now);
  log(`seeded ${guests.length} guests, and ${await seedJourneys(db, [...users, ...guests], now)} steps that new people took in the app`);

  // What the backend writes down once the limits exist: an event an editor hid, texts that were written ahead, and
  // how close each day came to a limit.
  const appLog = (id: string, at: Date, action: string, actor: [type: string, id: string, email: string | null], source: string, details: object) =>
    db.query('insert into app_audit_events (id, occurred_at, action, actor_type, actor_id, actor_email, source, details) values ($1,$2,$3,$4,$5,$6,$7,$8)', [id, at, action, ...actor, source, details]);
  const jordan: Parameters<typeof appLog>[3] = [byJordan.type, byJordan.id, byJordan.email];
  await appLog(randomUUID(), new Date(now - 4 * 86_400_000), 'event.hide', jordan, 'admin_api', { eventId: discover.hidden.id, placeId: discover.hidden.placeId, title: discover.hidden.title, reason: 'The bar says it has stopped' });
  const handedIn = now - AHEAD_DAYS * 86_400_000;
  for (const [n, { cities, minutes, ...b }] of BATCHES.entries()) {
    const guides = Object.values(cities).reduce((a, c) => a + c, 0);
    const at = handedIn - (BATCHES.length - n) * 60_000;
    // A hundred at a time, as the backend takes them, and then what it made.
    for (let i = 0; i * 100 < guides; i++) await appLog(randomUUID(), new Date(at + i * 2000), 'guide.prepare', jordan, 'admin_api', { count: Math.min(100, guides - i * 100) });
    const each = price.sonnet(10_500, 0, 750) / 2 + price.webSearch(3); // a batch pays half for Claude, and all of it for searches
    const costUsd = Math.round((guides + b.leftOut + b.failed) * each * 1e4) / 1e4;
    await appLog(randomUUID(), new Date(at + 20_000), 'guide.batch', jordan, 'admin_api', { batch: b.id, count: guides, costUsd });
    const endedAt = handedIn - (BATCHES.length - n) * 40 * 60_000;
    await upsertGuideBatches(db, [{
      ...b, guides, costUsd, startedAt: new Date(endedAt - minutes * 60_000).toISOString(), endedAt: new Date(endedAt).toISOString(), model: 'claude-sonnet-5-6', promptVersion: '3.0.0',
      cities: Object.entries(cities).map(([city, n]) => ({ city, guides: n })),
    }]);
  }
  // And a few that an editor had written one at a time, with their narration.
  const own = helpers(rng(20261226));
  for (let i = 0; i < 5; i++) {
    const at = new Date(now - 3 * 86_400_000 - (5 - i) * 4 * 60_000);
    const [inputTokens, outputTokens, characters] = [own.int(9000, 13_000), own.int(820, 980), own.int(2900, 4000)];
    const call = { uid: 'system', placeId: `ChIJ${randomUUID().replaceAll('-', '').slice(0, 23)}`, requestId: randomUUID(), tier: 'premium', requests: 1 };
    const paid: UsageRow[] = [
      { ...call, at, provider: 'google', model: 'places-details-enterprise', operation: 'place_details', cost: price.placeDetails(1) },
      { ...call, at, provider: 'anthropic', model: 'claude-sonnet-5-6', operation: 'place_content', inputTokens, outputTokens, cost: price.sonnet(inputTokens, 0, outputTokens) },
      { ...call, at, provider: 'anthropic', model: 'web-search', operation: 'place_content', requests: 5, cost: price.webSearch(5) },
      { ...call, at, provider: 'elevenlabs', model: 'eleven_multilingual_v2', operation: 'tts', characters, cost: price.eleven(characters) },
    ];
    await insertUsageRows(db, paid);
    await appLog(randomUUID(), new Date(at.getTime() + 55_000), 'guide.write', jordan, 'admin_api', { placeId: call.placeId, replacing: i < 2, tier: 'premium', narrated: true, characters, credits: Math.round(characters / 2) });
  }
  const limit = DEMO_LIMITS.ai.day;
  const close = await db.query<{ day: string; percent: number; at: Date }>(
    `select day, percent, min(at) as at from (
       select to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD') as day, occurred_at as at,
              sum(cost_usd) over (partition by (occurred_at at time zone 'UTC')::date order by occurred_at, id) as spent
         from usage_events where provider <> 'google' and occurred_at >= date_trunc('day', now(), 'UTC') - make_interval(days => $1 - 1)
     ) x cross join unnest($3::int[]) as percent
     where spent >= $2 * percent / 100.0 group by day, percent`,
    [FAST_DAYS, limit, [50, NEARLY * 100, 100]],
  );
  for (const { day, percent, at } of close.rows) {
    const action = percent < 100 ? 'budget.warning' : 'budget.reached';
    await appLog(`budget-ai-day-${day}-${percent}`, at, action, ['system', 'backend', null], 'backend', { purse: 'ai', period: 'day', percent, spentUsd: (limit * percent) / 100, limitUsd: limit });
  }

  // ---------- Console audit history (chronological, so the hash chain is valid) ----------
  // Two entries quote someone else's words, which name a person: the backend's answer, as it was written down
  // until December 24, 2026, and Microsoft's.
  const refusedReset = `World Guide API POST /users/${users[5]!.uid}/reset-trial failed: 503 no healthy upstream`;
  const refusedSignIn = `AADSTS50105: Your administrator has configured the application World Guide Admin ('${randomUUID()}') to block users unless they are specifically granted ('assigned') access to the application. The signed in user 'quinn.harper@contoso-travel.example' is blocked because they are not a direct member of a group with access.`;
  const admin = (key: string, name: string) => ({ actorType: 'admin' as const, actorId: adminIds[key]!, actorName: name });
  const history: { ago: number; entry: Parameters<typeof recordAudit>[0] }[] = [
    { ago: 60 * 24, entry: { actorType: 'system', actorName: 'seed', action: 'system.bootstrap', details: { note: 'Console initialised' } } },
    { ago: 59.9 * 24, entry: { ...admin('owner', 'Avery Chen'), action: 'token.create', targetType: 'token', targetId: scim.id, targetName: 'Entra ID provisioning', details: { kind: 'scim', prefix: scim.prefix } } },
    ...['a1', 'a2', 'a3', 'a4', 'a5'].map((k, i) => ({
      ago: 59.8 * 24 - i, entry: { actorType: 'scim' as const, actorId: scim.id, actorName: 'Entra ID provisioning', action: 'scim.user.create', targetType: 'admin', targetId: adminIds[k]!, targetName: ADMINS.find((a) => a.key === k)!.name.join(' ') },
    })),
    ...groups.map((g, i) => ({
      ago: 59.7 * 24 - i, entry: { actorType: 'scim' as const, actorId: scim.id, actorName: 'Entra ID provisioning', action: 'scim.group.create', targetType: 'group', targetName: g.name, details: { members: g.members.length } },
    })),
    ...groups.filter((g) => g.role).map((g, i) => ({
      ago: 59 * 24 - i, entry: { ...admin('owner', 'Avery Chen'), action: 'group.role.update', targetType: 'group', targetName: g.name, details: { from: null, to: g.role } },
    })),
    { ago: RAISED.daysAgo * 24, entry: { ...admin('editor', 'Jordan Patel'), action: 'appuser.limit.update', targetType: 'app_user', targetId: spent.raised.uid, details: { tokens: RAISED.tokens, before: spent.raised.before, reason } } },
    { ago: 21 * 24, entry: { ...admin('viewer', 'Sam Rivera'), action: 'access.denied', outcome: 'denied', targetType: 'permission', targetId: 'audit:read', details: { where: '/audit', role: 'viewer' } } },
    { ago: 14 * 24, entry: { actorType: 'scim', actorId: scim.id, actorName: 'Entra ID provisioning', action: 'scim.user.deactivate', targetType: 'admin', targetId: adminIds.a4!, targetName: 'Taylor Brooks', details: { method: 'PATCH', changed: ['active'] } } },
    { ago: 12 * 24, entry: { ...admin('editor', 'Jordan Patel'), action: 'appuser.trial.reset', outcome: 'failure', targetType: 'app_user', targetId: users[5]!.uid, details: { error: refusedReset } } },
    { ago: 9 * 24, entry: { ...admin('editor', 'Jordan Patel'), action: 'appuser.trial.reset', targetType: 'app_user', targetId: users[3]!.uid, details: { reason: 'Support ticket' } } },
    { ago: 6 * 24, entry: { actorType: 'system', action: 'auth.login', outcome: 'failure', details: { method: 'entra_oidc', error: 'access_denied', description: refusedSignIn.slice(0, 300) } } },
    { ago: 4 * 24, entry: { ...admin('editor', 'Jordan Patel'), action: 'event.hide', targetType: 'event', targetId: discover.hidden.id, targetName: `${discover.hidden.title}, ${discover.hidden.placeName}`, details: { reason: 'The bar says it has stopped' } } },
    { ago: 3 * 24, entry: { ...admin('owner', 'Avery Chen'), action: 'privacy.disable', details: {} } },
    { ago: 3 * 24 - 0.2, entry: { ...admin('owner', 'Avery Chen'), action: 'privacy.enable', details: {} } },
    { ago: 1, entry: { ...admin('editor', 'Jordan Patel'), action: 'audit.export', details: { rows: 42, format: 'csv' } } },
  ];
  for (const h of history.sort((a, b) => b.ago - a.ago)) {
    await recordAudit({ ...h.entry, ip: `203.0.113.${int(2, 250)}`, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', occurredAt: new Date(now - h.ago * 3600_000) });
  }
  log('seeded admins, groups, app audit events and console audit history');
  await setSetting('demo_complete', true, db); // always last: a build does a seed again that was cut off before this (scripts/vercel-build.ts)
  return { scimToken: scim.token, adminIds };
}

if (isMain(import.meta.url)) {
  seedDemo()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(closePool);
}

