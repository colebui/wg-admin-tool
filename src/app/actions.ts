'use server';
// Every mutation in the console goes through here. Each action:
//   1. checks the permission (requirePermission audits and throws when it's missing),
//   2. validates input, 3. makes the change, 4. writes an audit entry (in the same transaction where possible).
import { redirect, unstable_rethrow } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { changeData, query, one, tx, type Queryable } from '@/lib/db';
import { config } from '@/lib/config';
import { ROLES, type Role } from '@/lib/rbac';
import { getAdmin, adminLabel, ownersLeft } from '@/lib/admins';
import { createToken, revokeToken } from '@/lib/tokens';
import { verifyAuditChain, recordAudit, type ChainReport } from '@/lib/audit';
import { WorldGuideApi, describeSync, liveBackend, syncWorldGuide } from '@/lib/worldguide';
import { localEvents, shows } from '@/lib/discover';
import { demoSignInOpen } from '@/lib/demo-login';
import { getSetting, setSetting } from '@/lib/settings';
import { getAppUser } from '@/lib/spend';
import { num } from '@/lib/format';
import { requestMeta } from '@/lib/request';
import { allowRequest } from '@/lib/rate-limit';
import { typed } from '@/lib/text';
import {
  auditAs, createSession, destroySession, getSession, requirePermission, ForbiddenError, type Session,
} from '@/lib/session';

export interface ActionState {
  ok?: string;
  error?: string;
  token?: string;
  report?: ChainReport;
}

const fail = (error: string): ActionState => ({ error });
const PERSONA_LOCKED = 'The demo sign-in personas are locked in the public demo. Try one of the other admins.';
const RATE_LIMITED = 'You’re going a bit fast for the public demo. Wait a minute and try again.';

/** In the public demo, the sign-in personas and the Microsoft-signed-in owner can't be changed by visitors. */
const lockedInPublicDemo = (a: { source: string; oidc_subject: string | null }) =>
  config.publicDemo && (a.source === 'demo' || a.source === 'bootstrap' || a.oidc_subject !== null);

async function guarded(fn: () => Promise<ActionState>): Promise<ActionState> {
  if (!(await allowRequest('write'))) return fail(RATE_LIMITED);
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ForbiddenError) return fail('You don’t have permission to do that. The attempt was logged.');
    unstable_rethrow(err); // a redirect, to the sign-in page for example
    // As a message in the form. Thrown, it would replace the whole console with an error page.
    console.error(err);
    return fail('Something went wrong here. Try again in a moment.');
  }
}

const parseRole = (v: FormDataEntryValue | null): Role | null | 'invalid' => {
  if (v === null || v === '' || v === 'none') return null;
  return (ROLES as readonly string[]).includes(String(v)) ? (String(v) as Role) : 'invalid';
};

// ---------- Session ----------

export async function setPrivacyMode(on: boolean): Promise<ActionState> {
  return guarded(async () => {
    const session = on ? await getSession() : await requirePermission('pii:reveal', 'privacy.disable');
    if (!session) redirect('/login');
    if (!on && config.forcePrivacyMode) return fail('Privacy mode is locked on by FORCE_PRIVACY_MODE.');
    await query('update sessions set privacy_mode = $1 where id_hash = $2', [on, session.idHash]);
    await auditAs(session, { action: on ? 'privacy.enable' : 'privacy.disable' });
    revalidatePath('/', 'layout');
    return { ok: on ? 'Privacy mode on' : 'Privacy mode off' };
  });
}

export async function signOut() {
  const session = await getSession();
  if (session) await auditAs(session, { action: 'auth.logout', targetType: 'admin', targetId: session.admin.id });
  await destroySession();
  redirect('/login');
}

export async function demoSignIn(formData: FormData) {
  if (!(await demoSignInOpen())) redirect('/login?error=demo_disabled');
  if (!(await allowRequest('signIn'))) redirect('/login?error=rate_limited');
  const role = parseRole(formData.get('role'));
  if (!role || role === 'invalid') redirect('/login');
  const admin = await one<{ id: string; display_name: string }>(
    `select id, display_name from admins where source = 'demo' and role = $1 and active order by created_at limit 1`,
    [role],
  );
  if (!admin) redirect('/login?error=no_demo_data');
  const meta = await requestMeta();
  await recordAudit({
    actorType: 'admin', actorId: admin.id, actorName: admin.display_name, action: 'auth.login',
    targetType: 'admin', targetId: admin.id, ip: meta.ip, userAgent: meta.userAgent, details: { method: 'demo', role },
  });
  await createSession(admin.id);
  redirect('/');
}

/** What World Guide's backend would write in its own log. Only for the demo, which has no backend. */
const demoAppLog = (session: Session, action: string, targetUid: string | null, details: object, db: Queryable) =>
  db.query(
    `insert into app_audit_events (id, occurred_at, action, actor_type, actor_id, actor_email, target_uid, source, details)
     values (gen_random_uuid()::text, now(), $1, 'admin', $2, $3, $4, 'admin_api', $5)`,
    [action, session.admin.id, session.admin.email, targetUid, details],
  );

// ---------- App users ----------

/** SQL: the account `$1`, and every other one of the same person. The backend changes them all, so the console's copy has to follow. */
const THEIR_ACCOUNTS = '(uid = $1 or person = (select person from app_users where uid = $1))';

/** The most the backend gives one person a month, so that a typing mistake can't become expensive. */
const MOST_USD = 1000;

/**
 * How many tokens one person gets a month from now on, or what comes with their plan again. World Guide's backend keeps
 * it and goes by it. The console changes its own copy as well, so the page doesn't show the old number until the next sync.
 */
export async function setTokenLimit(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('appusers:write', 'appuser.limit');
    const uid = String(formData.get('uid') ?? '');
    const reason = typed(formData.get('reason'), 200);
    const raw = (typed(formData.get('tokens'), 40) ?? '').replace(/[,\s]/g, '');
    const [user, system] = await Promise.all([getAppUser(uid), getSetting('token_system')]);
    if (!user || user.auth_deleted) return fail('User not found.');
    const api = await liveBackend();
    const simulated = !api && Boolean(await getSetting('demo_data')); // the demo has no backend: apply it locally, so the flow can be shown
    if (!api && !simulated) return fail('World Guide backend is not connected (WORLD_GUIDE_ADMIN_API_URL).');
    const usual = system?.plans[user.plan]?.tokens;
    if (!system || usual === undefined || !user.tokens) return fail('The backend that is live now has no tokens yet. They come with its next deploy.');
    const inDollars = (tokens: number) => Math.round(tokens * system.usdPerToken * 100) / 100;
    const tokens = Number(raw);
    if (!/^\d{1,9}$/.test(raw) || inDollars(tokens) > MOST_USD) return fail(`Enter a whole number, up to ${num(MOST_USD / system.usdPerToken)}.`);
    const isUsual = tokens === usual; // what comes with the plan, also when that changes some day
    const target = { targetType: 'app_user', targetId: uid } as const;
    if (api) {
      try {
        await api.setTokenLimit(uid, isUsual ? null : inDollars(tokens), { id: session.admin.id, email: session.admin.email }, reason);
      } catch (err) {
        await auditAs(session, { action: 'appuser.limit.update', outcome: 'failure', ...target, details: { error: (err as Error).message } });
        return fail('World Guide backend refused the change. See the audit log for details.');
      }
    }
    const before = user.tokens.limit;
    await changeData(async (db) => {
      // Each account goes back to its own plan. Only one of them may have the subscription.
      await db.query(
        `update app_users set tokens_limit = coalesce($2, ($3::jsonb->plan->>'tokens')::numeric) where ${THEIR_ACCOUNTS} and tokens_limit is not null`,
        [uid, isUsual ? null : tokens, system.plans],
      );
      if (simulated) await demoAppLog(session, 'tokens.limit', uid, { limitUsd: isUsual ? null : inDollars(tokens), previousLimitUsd: before === usual ? null : inDollars(before), reason: reason ?? null }, db);
      await auditAs(session, { action: 'appuser.limit.update', ...target, details: { tokens, before, reason: reason ?? null, simulated } }, db);
    });
    revalidatePath(`/users/${uid}`);
    return { ok: isUsual ? `Back to the usual ${num(usual)} tokens a month` : `${num(tokens)} tokens a month from now on` };
  });
}

export async function resetTrial(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('appusers:write', 'appuser.trial.reset');
    const uid = String(formData.get('uid') ?? '');
    const reason = typed(formData.get('reason'), 200);
    const user = await one<{ used_days: string[] }>('select used_days from app_users where uid = $1', [uid]);
    if (!user) return fail('User not found.');
    const api = await liveBackend();
    let previousUsedDays = user.used_days;
    let simulated = false;
    if (api) {
      try {
        previousUsedDays = (await api.resetTrial(uid, { id: session.admin.id, email: session.admin.email }, reason)).previousUsedDays;
      } catch (err) {
        await auditAs(session, { action: 'appuser.trial.reset', outcome: 'failure', targetType: 'app_user', targetId: uid, details: { error: (err as Error).message } });
        return fail('World Guide backend refused the reset. See the audit log for details.');
      }
    } else if (await getSetting('demo_data')) {
      simulated = true; // demo dataset without a backend: apply locally so the flow can be shown
    } else {
      return fail('World Guide backend is not connected (WORLD_GUIDE_ADMIN_API_URL).');
    }
    const startTokens = (await getSetting('token_system'))?.startTokens ?? 0;
    await changeData(async (db) => {
      // They have at least as many tokens as at the start again.
      await db.query(`update app_users set used_days = '{}', tokens_extra = case when tokens_extra < $2 then $2 else tokens_extra end where ${THEIR_ACCOUNTS}`, [uid, startTokens]);
      if (simulated) await demoAppLog(session, 'trial.reset', uid, { previousUsedDays, reason: reason ?? null }, db);
      await auditAs(session, { action: 'appuser.trial.reset', targetType: 'app_user', targetId: uid, details: { previousUsedDays: previousUsedDays.length, reason: reason ?? null, simulated } }, db);
    });
    revalidatePath(`/users/${uid}`);
    return { ok: `Free trial reset (${previousUsedDays.length} of 5 days were used)` };
  });
}

/** What an ElevenLabs plan allows per month, for the credit meter on Overview. Empty removes it. */
export async function setCreditLimit(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('appusers:write', 'settings.credits');
    const raw = (typed(formData.get('monthly'), 40) ?? '').replace(/[,\s]/g, '');
    const resetDay = Number(typed(formData.get('resetDay'), 40) ?? 1);
    if (raw !== '' && !/^\d{1,9}$/.test(raw)) return fail('Enter a whole number of credits, or leave it empty.');
    if (!Number.isInteger(resetDay) || resetDay < 1 || resetDay > 31) return fail('Pick a day of the month from 1 to 31.');
    const next = raw === '' || Number(raw) === 0 ? null : { monthly: Number(raw), resetDay };
    await changeData(async (db) => {
      await setSetting('elevenlabs_credits', next, db);
      await auditAs(session, { action: 'settings.credits.update', targetType: 'setting', targetId: 'elevenlabs_credits', details: next ?? { removed: true } }, db);
    });
    revalidatePath('/');
    return { ok: next ? `Limit set to ${next.monthly.toLocaleString('en-US')} credits a month` : 'Limit removed' };
  });
}

// ---------- Local events ----------

/**
 * Hides an event from everyone using the app, or brings it back. With `days=all` that goes for each day of the week
 * the show is on. World Guide knows those as separate events, so each is asked for and recorded on its own.
 */
export async function setEventHidden(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const hidden = formData.get('hidden') === 'true';
    const action = hidden ? 'event.hide' : 'event.unhide';
    const session = await requirePermission('events:write', action);
    const id = String(formData.get('id') ?? '');
    const reason = typed(formData.get('reason'), 200);
    const all = await localEvents();
    const event = all.find((e) => e.id === id);
    if (!event) return fail('That event is gone. It may have been replaced by the last sync.');
    const others = formData.get('days') === 'all' ? shows(all).find((show) => show.includes(event))!.filter((e) => e !== event) : [];
    // The picked one goes last. Until it has changed, its sheet stays open and can say what went wrong.
    const events = [...others, event];
    const api = await liveBackend();
    if (!api && !(await getSetting('demo_data'))) return fail('World Guide backend is not connected (WORLD_GUIDE_ADMIN_API_URL).');
    // One after the other: with each, the backend puts together anew what the app gets for that area.
    for (const [done, e] of events.entries()) {
      const target = { action, targetType: 'event', targetId: e.id, targetName: `${e.title}, ${e.place_name}` };
      try {
        await api?.setEventHidden(e.id, hidden, { id: session.admin.id, email: session.admin.email }, reason);
      } catch (err) {
        await auditAs(session, { ...target, outcome: 'failure', details: { reason: reason ?? null, error: (err as Error).message } });
        if (done) revalidatePath('/discover');
        return fail(`World Guide’s backend didn’t accept that${done ? ` for all days, only for ${done} of ${events.length}` : ''}. The audit log has the details.`);
      }
      await changeData(async (db) => {
        await db.query('update local_events set hidden = $2 where id = $1', [e.id, hidden]);
        if (!api) await demoAppLog(session, action, null, { eventId: e.id, placeId: e.place_id, title: e.title, reason: reason ?? null }, db);
        await auditAs(session, { ...target, details: { reason: reason ?? null, simulated: !api } }, db);
      });
    }
    revalidatePath('/discover');
    return { ok: `“${event.title}” is ${hidden ? 'hidden from' : 'back in'} the app` };
  });
}

// ---------- Admins & groups ----------

async function assertOwnerRemains(db: Queryable) {
  if (!(await ownersLeft(db)).length) throw new Error('LAST_OWNER');
}

export async function setAdminRole(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('admins:write', 'admin.role');
    const adminId = String(formData.get('adminId') ?? '');
    const role = parseRole(formData.get('role'));
    if (role === 'invalid') return fail('Unknown role.');
    try {
      return await tx(async (db) => {
        const before = await getAdmin(adminId, db);
        if (!before) return fail('Admin not found.');
        if (lockedInPublicDemo(before)) return fail(PERSONA_LOCKED);
        await db.query('update admins set role = $2, updated_at = now() where id = $1', [adminId, role]);
        await assertOwnerRemains(db);
        const after = await getAdmin(adminId, db);
        if (!after?.effective_role) await db.query('delete from sessions where admin_id = $1', [adminId]);
        await auditAs(session, {
          action: 'admin.role.update', targetType: 'admin', targetId: adminId, targetName: adminLabel(before),
          details: { from: before.role, to: role, effectiveFrom: before.effective_role, effectiveTo: after?.effective_role ?? null },
        }, db);
        revalidatePath('/admins');
        // Without a name: the message stands in that person's row, and would show who it is in privacy mode.
        return { ok: after?.effective_role ? `The role is now ${after.effective_role}` : 'No access anymore' };
      });
    } catch (err) {
      if ((err as Error).message === 'LAST_OWNER') return fail('That would leave the console without an owner.');
      throw err;
    }
  });
}

export async function setGroupRole(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('admins:write', 'group.role');
    const groupId = String(formData.get('groupId') ?? '');
    const role = parseRole(formData.get('role'));
    if (role === 'invalid') return fail('Unknown role.');
    try {
      return await tx(async (db) => {
        const before = await one<{ display_name: string; role: Role | null }>('select display_name, role from admin_groups where id = $1', [groupId], db);
        if (!before) return fail('Group not found.');
        await db.query('update admin_groups set role = $2, updated_at = now() where id = $1', [groupId, role]);
        await assertOwnerRemains(db);
        await auditAs(session, { action: 'group.role.update', targetType: 'group', targetId: groupId, targetName: before.display_name, details: { from: before.role, to: role } }, db);
        revalidatePath('/admins');
        return { ok: `${before.display_name} now grants ${role ?? 'no role'}` };
      });
    } catch (err) {
      if ((err as Error).message === 'LAST_OWNER') return fail('That would leave the console without an owner.');
      throw err;
    }
  });
}

export async function revokeAdminSessions(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('admins:write', 'admin.sessions.revoke');
    const adminId = String(formData.get('adminId') ?? '');
    const target = await getAdmin(adminId);
    if (!target) return fail('Admin not found.');
    if (lockedInPublicDemo(target)) return fail(PERSONA_LOCKED);
    const res = await query<{ id_hash: string }>('delete from sessions where admin_id = $1 returning id_hash', [adminId]);
    await auditAs(session, { action: 'admin.sessions.revoke', targetType: 'admin', targetId: adminId, targetName: adminLabel(target), details: { sessions: res.length } });
    revalidatePath('/admins');
    return { ok: `Signed out of ${res.length} session${res.length === 1 ? '' : 's'}` };
  });
}

// ---------- Tokens ----------

export async function createScimToken(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('tokens:manage', 'token.create');
    if (config.publicDemo) return fail('Creating SCIM tokens is turned off in the public demo.');
    const name = typed(formData.get('name'), 80) ?? 'Entra ID provisioning';
    const created = await tx(async (db) => {
      const t = await createToken('scim', name, session.admin.id, db);
      await auditAs(session, { action: 'token.create', targetType: 'token', targetId: t.id, targetName: name, details: { kind: 'scim', prefix: t.prefix } }, db);
      return t;
    });
    revalidatePath('/settings');
    return { ok: 'Token created. Copy it now; it won’t be shown again.', token: created.token };
  });
}

export async function revokeScimToken(_: ActionState, formData: FormData): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('tokens:manage', 'token.revoke');
    const id = String(formData.get('id') ?? '');
    return tx(async (db) => {
      const t = await revokeToken(id, db);
      if (!t) return fail('Token not found or already revoked.');
      await auditAs(session, { action: 'token.revoke', targetType: 'token', targetId: id, targetName: t.name }, db);
      revalidatePath('/settings');
      return { ok: `Revoked “${t.name}”` };
    });
  });
}

// ---------- Sync & audit ----------

export async function runSync(): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('sync:run', 'sync.run');
    const api = WorldGuideApi.fromEnv();
    if (!api) return fail('Set WORLD_GUIDE_ADMIN_API_URL and WORLD_GUIDE_ADMIN_API_KEY to connect the World Guide backend.');
    const r = await syncWorldGuide(api, { actorType: 'admin', actorId: session.admin.id, actorName: adminLabel(session.admin) });
    // No revalidatePath: it renews whatever page is open by now, and opening a person or a request is written to the
    // audit log. SyncButton tells the pages that may be renewed (newData).
    return { [r.error ? 'error' : 'ok']: describeSync(r) };
  });
}

export async function verifyChain(): Promise<ActionState> {
  return guarded(async () => {
    const session = await requirePermission('audit:read', 'audit.verify');
    const report = await verifyAuditChain();
    await auditAs(session, { action: 'audit.verify', outcome: report.ok ? 'success' : 'failure', details: { ...report } });
    revalidatePath('/audit');
    return report.ok ? { ok: `All ${report.checked} entries verified`, report } : { error: report.reason ?? 'Chain broken', report };
  });
}
