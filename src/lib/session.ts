import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { one, query } from './db';
import { randomToken, sha256 } from './crypto';
import { getAdmin, adminLabel, type AdminWithRole } from './admins';
import { can, type Permission, type Role } from './rbac';
import { recordAudit } from './audit';
import { requestMeta } from './request';
import { masker, type Masker } from './mask';
import { config } from './config';

export const SESSION_COOKIE = 'wga_session';
const ABSOLUTE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const IDLE_TTL_MS = 60 * 60 * 1000; // 1 hour without activity
const TOUCH_EVERY_MS = 60 * 1000;

export interface Session {
  idHash: string;
  admin: AdminWithRole;
  role: Role;
  privacy: boolean;
  /** true when FORCE_PRIVACY_MODE is set, or the role can't reveal data */
  privacyLocked: boolean;
  mask: Masker;
  can: (p: Permission) => boolean;
}

export async function createSession(adminId: string): Promise<void> {
  const token = randomToken(32);
  const meta = await requestMeta();
  await query(
    `insert into sessions (id_hash, admin_id, ip, user_agent, expires_at) values ($1, $2, $3, $4, $5)`,
    [sha256(token), adminId, meta.ip, meta.userAgent, new Date(Date.now() + ABSOLUTE_TTL_MS)],
  );
  await query('update admins set last_login_at = now() where id = $1', [adminId]);
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax',
    path: '/',
    maxAge: ABSOLUTE_TTL_MS / 1000,
  });
}

/** Resolves the current admin. Cached per request. Returns null for any invalid or expired session. */
export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const idHash = sha256(token);
  const row = await one<{ admin_id: string; privacy_mode: boolean; expires_at: Date; last_seen_at: Date }>(
    'select admin_id, privacy_mode, expires_at, last_seen_at from sessions where id_hash = $1',
    [idHash],
  );
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at.getTime() < now || row.last_seen_at.getTime() + IDLE_TTL_MS < now) {
    await query('delete from sessions where id_hash = $1', [idHash]);
    return null;
  }
  const admin = await getAdmin(row.admin_id);
  // Deprovisioned in Entra (SCIM active=false) or lost every role: the session dies immediately.
  if (!admin || !admin.active || !admin.effective_role) {
    await query('delete from sessions where id_hash = $1', [idHash]);
    return null;
  }
  if (now - row.last_seen_at.getTime() > TOUCH_EVERY_MS) {
    await query('update sessions set last_seen_at = now() where id_hash = $1', [idHash]);
  }
  const role = admin.effective_role;
  const privacyLocked = config.forcePrivacyMode || !can(role, 'pii:reveal');
  const privacy = privacyLocked || row.privacy_mode;
  return {
    idHash,
    admin,
    role,
    privacy,
    privacyLocked,
    mask: masker(privacy),
    can: (p) => can(role, p),
  };
});

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await query('delete from sessions where id_hash = $1', [sha256(token)]);
  jar.delete(SESSION_COOKIE);
}

/** For pages and layouts: redirects to /login without a session. */
export async function requireSession(): Promise<Session> {
  const session = await getSession();
  if (!session) redirect('/login');
  return session;
}

export class ForbiddenError extends Error {
  constructor(public permission: Permission) {
    super(`Missing permission ${permission}`);
  }
}

/** Audit helper that fills in the actor and request metadata from the current session. */
export async function auditAs(
  session: Session,
  entry: Omit<Parameters<typeof recordAudit>[0], 'actorType' | 'actorId' | 'actorName' | 'ip' | 'userAgent'>,
  db?: Parameters<typeof recordAudit>[1],
) {
  const meta = await requestMeta();
  return recordAudit(
    {
      ...entry,
      actorType: 'admin',
      actorId: session.admin.id,
      actorName: adminLabel(session.admin),
      ip: meta.ip,
      userAgent: meta.userAgent,
    },
    db,
  );
}

async function denied(session: Session, permission: Permission, where: string) {
  await auditAs(session, {
    action: 'access.denied',
    outcome: 'denied',
    targetType: 'permission',
    targetId: permission,
    details: { where, role: session.role },
  });
}

/** For pages: requires a session and a permission, otherwise audits and shows the forbidden page. */
export async function requirePagePermission(permission: Permission, where: string): Promise<Session> {
  const session = await requireSession();
  if (!session.can(permission)) {
    await denied(session, permission, where);
    redirect(`/forbidden?need=${encodeURIComponent(permission)}`);
  }
  return session;
}

/** For server actions and route handlers: throws ForbiddenError (after auditing) when not allowed. */
export async function requirePermission(permission: Permission, where: string): Promise<Session> {
  const session = await getSession();
  if (!session) redirect('/login');
  if (!session.can(permission)) {
    await denied(session, permission, where);
    throw new ForbiddenError(permission);
  }
  return session;
}
