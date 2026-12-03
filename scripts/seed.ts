// Seeds a realistic demo dataset: admins + Entra-style groups, ~50 World Guide users,
// 90 days of usage priced with the backend's real price table, app audit events,
// and a console audit history. Every name and email is fictional.
import './env';
import { pool, closePool } from '../src/lib/db';
import { recordAudit } from '../src/lib/audit';
import { createToken } from '../src/lib/tokens';
import { randomUUID } from 'node:crypto';
import { generateUsage, helpers, insertUsageCols, rng } from './usage-gen';
import { seedDemoTraces } from './trace-gen';

const rand = rng(20261203);
const { between, int, pick } = helpers(rand);

const FIRST = ['Maya', 'Leo', 'Priya', 'Noah', 'Sofia', 'Ethan', 'Aisha', 'Lucas', 'Hana', 'Mateo', 'Zoe', 'Omar', 'Ivy', 'Kai', 'Elena', 'Ravi', 'Chloe', 'Diego', 'Nora', 'Felix', 'Amara', 'Theo', 'Yuki', 'Isla', 'Arjun', 'Mila', 'Jonah', 'Lena', 'Samir', 'Ada'];
const LAST = ['Okafor', 'Lindqvist', 'Nakamura', 'Moreau', 'Haddad', 'Kowalski', 'Ferreira', 'Brennan', 'Castillo', 'Novak', 'Achebe', 'Larsen', 'Duarte', 'Sato', 'Whitfield', 'Mensah', 'Rossi', 'Iyer', 'Keller', 'Vance'];
const DOMAINS = ['gmail.com', 'icloud.com', 'outlook.com', 'proton.me', 'yahoo.com'];

/**
 * personasOnly: just the three demo sign-in personas (owner, editor, viewer) and nothing else.
 * Use it on a database that holds real World Guide data synced from adminApi, so you can sign in
 * with DEMO_LOGIN before Entra ID is set up, without mixing fictional users into real numbers.
 */
export async function seedDemo({ log = console.log, personasOnly = false } = {}) {
  const db = pool();
  const existing = await db.query(personasOnly ? `select 1 from admins where source = 'demo' limit 1` : 'select 1 from admins limit 1');
  if (existing.rowCount) {
    log(personasOnly ? 'demo personas already exist' : 'database already has data; run `npm run db:reset` for a fresh demo dataset');
    return;
  }

  // ---------- Console admins (as SCIM would provision them) ----------
  const admins = [
    { key: 'owner', name: ['Avery', 'Chen'], title: 'Head of Platform', source: 'demo', role: 'owner' },
    { key: 'editor', name: ['Jordan', 'Patel'], title: 'Support Lead', source: 'demo', role: 'editor' },
    { key: 'viewer', name: ['Sam', 'Rivera'], title: 'Finance Analyst', source: 'demo', role: 'viewer' },
    { key: 'a1', name: ['Morgan', 'Blake'], title: 'Security Engineer', source: 'scim', role: null },
    { key: 'a2', name: ['Riley', 'Nguyen'], title: 'Support Specialist', source: 'scim', role: null },
    { key: 'a3', name: ['Casey', 'Oduya'], title: 'Data Analyst', source: 'scim', role: null },
    { key: 'a4', name: ['Taylor', 'Brooks'], title: 'Contractor', source: 'scim', role: null, inactive: true },
    { key: 'a5', name: ['Quinn', 'Harper'], title: 'Marketing', source: 'scim', role: null },
  ] as const;
  const adminIds: Record<string, string> = {};
  for (const a of admins.filter((x) => !personasOnly || x.source === 'demo')) {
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
  if (personasOnly) {
    await recordAudit({ actorType: 'system', actorName: 'seed', action: 'system.bootstrap', details: { note: 'Demo sign-in personas added', personasOnly: true } });
    log('added demo personas: Avery Chen (owner), Jordan Patel (editor), Sam Rivera (viewer)');
    return;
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
  type U = { uid: string; weight: number; plan: 'free' | 'subscriber'; joined: number; premiumShare: number };
  const users: U[] = [];
  const now = Date.now();
  for (let i = 0; i < 52; i++) {
    const uid = Array.from({ length: 28 }, () => pick('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'.split(''))).join('');
    const anonymous = rand() < 0.3;
    const first = pick(FIRST);
    const last = pick(LAST);
    const plan = !anonymous && rand() < 0.3 ? 'subscriber' : 'free';
    const joined = int(1, 120);
    const weight = Math.pow(rand(), 2.2) * (plan === 'subscriber' ? 3 : 1); // a few heavy users, a long tail
    const usedDays = plan === 'free'
      ? Array.from({ length: Math.min(5, int(0, 6)) }, (_, d) => new Date(now - (d * 3 + 1) * 86_400_000).toISOString().slice(0, 10))
      : [];
    await db.query(
      `insert into app_users (uid, email, display_name, providers, is_anonymous, plan, used_days, created_at, last_sign_in_at, monthly_budget_usd)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [uid, anonymous ? null : `${first.toLowerCase()}.${last.toLowerCase()}${int(1, 99)}@${pick(DOMAINS)}`,
        anonymous ? null : `${first} ${last}`, anonymous ? [] : [pick(['apple.com', 'apple.com', 'google.com'])], anonymous,
        plan, usedDays, new Date(now - joined * 86_400_000), new Date(now - int(0, 10) * 86_400_000),
        plan === 'subscriber' && rand() < 0.5 ? pick([5, 10, 15]) : null],
    );
    users.push({ uid, weight, plan, joined, premiumShare: plan === 'subscriber' ? 0.45 : 0.12 });
  }

  // ---------- 90 days of usage ----------
  const cols = generateUsage(users, rand, { now });
  await insertUsageCols(db, cols);
  log(`seeded ${cols.id.length} usage events for ${users.length} app users`);

  // ---------- World Guide's own audit trail ----------
  const deleted = users.find((u) => u.plan === 'free' && u.weight < 0.2)!;
  const appAudit = [
    ...users.filter((u) => u.plan === 'subscriber').slice(0, 6).map((u) => ({
      action: 'subscription.update', actor: { type: 'system', id: 'revenuecat' }, uid: u.uid, source: 'revenuecat',
      details: { eventType: 'INITIAL_PURCHASE', active: true, productId: 'worldguide_plus_monthly', store: 'APP_STORE' }, ago: int(5, 80),
    })),
    ...users.filter((u) => u.plan === 'free').slice(0, 3).map((u) => ({
      action: 'trial.reset', actor: { type: 'admin', id: adminIds.editor!, email: 'jordan.patel@contoso-travel.example' }, uid: u.uid,
      source: 'admin_api', details: { previousUsedDays: ['2026-11-02', '2026-11-04', '2026-11-05', '2026-11-08', '2026-11-09'], reason: 'Support ticket' }, ago: int(3, 40),
    })),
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

  // ---------- Console audit history (chronological, so the hash chain is valid) ----------
  const admin = (key: string, name: string) => ({ actorType: 'admin' as const, actorId: adminIds[key]!, actorName: name });
  const history: { ago: number; entry: Parameters<typeof recordAudit>[0] }[] = [
    { ago: 60 * 24, entry: { actorType: 'system', actorName: 'seed', action: 'system.bootstrap', details: { note: 'Console initialised' } } },
    { ago: 59.9 * 24, entry: { ...admin('owner', 'Avery Chen'), action: 'token.create', targetType: 'token', targetId: scim.id, targetName: 'Entra ID provisioning', details: { kind: 'scim', prefix: scim.prefix } } },
    ...['a1', 'a2', 'a3', 'a4', 'a5'].map((k, i) => ({
      ago: 59.8 * 24 - i, entry: { actorType: 'scim' as const, actorId: scim.id, actorName: 'Entra ID provisioning', action: 'scim.user.create', targetType: 'admin', targetId: adminIds[k]!, targetName: admins.find((a) => a.key === k)!.name.join(' ') },
    })),
    ...groups.map((g, i) => ({
      ago: 59.7 * 24 - i, entry: { actorType: 'scim' as const, actorId: scim.id, actorName: 'Entra ID provisioning', action: 'scim.group.create', targetType: 'group', targetName: g.name, details: { members: g.members.length } },
    })),
    ...groups.filter((g) => g.role).map((g, i) => ({
      ago: 59 * 24 - i, entry: { ...admin('owner', 'Avery Chen'), action: 'group.role.update', targetType: 'group', targetName: g.name, details: { from: null, to: g.role } },
    })),
    { ago: 30 * 24, entry: { ...admin('editor', 'Jordan Patel'), action: 'appuser.budget.update', targetType: 'app_user', targetId: users[0]!.uid, details: { from: null, to: 10 } } },
    { ago: 21 * 24, entry: { ...admin('viewer', 'Sam Rivera'), action: 'access.denied', outcome: 'denied', targetType: 'permission', targetId: 'audit:read', details: { where: '/audit', role: 'viewer' } } },
    { ago: 14 * 24, entry: { actorType: 'scim', actorId: scim.id, actorName: 'Entra ID provisioning', action: 'scim.user.deactivate', targetType: 'admin', targetId: adminIds.a4!, targetName: 'Taylor Brooks', details: { method: 'PATCH', changed: ['active'] } } },
    { ago: 9 * 24, entry: { ...admin('editor', 'Jordan Patel'), action: 'appuser.trial.reset', targetType: 'app_user', targetId: users[3]!.uid, details: { reason: 'Support ticket' } } },
    { ago: 3 * 24, entry: { ...admin('owner', 'Avery Chen'), action: 'privacy.disable', details: {} } },
    { ago: 3 * 24 - 0.2, entry: { ...admin('owner', 'Avery Chen'), action: 'privacy.enable', details: {} } },
    { ago: 1, entry: { ...admin('editor', 'Jordan Patel'), action: 'audit.export', details: { rows: 42, format: 'csv' } } },
  ];
  for (const h of history.sort((a, b) => b.ago - a.ago)) {
    await recordAudit({ ...h.entry, ip: `203.0.113.${int(2, 250)}`, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', occurredAt: new Date(now - h.ago * 3600_000) });
  }
  log('seeded admins, groups, app audit events and console audit history');
  return { scimToken: scim.token, adminIds };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedDemo({ personasOnly: process.argv.includes('--personas-only') })
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(closePool);
}

