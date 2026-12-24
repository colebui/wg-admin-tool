import 'server-only';
import { cache } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { one, query } from './db';
import { cachedFor, type Cached } from './cache';
import { randomToken, sha256 } from './crypto';
import { adminLabel, withEffectiveRole, type AdminWithRole, type RawWithRole } from './admins';
import { can, type Permission, type Role } from './rbac';
import { recordAudit } from './audit';
import { allowRequest } from './rate-limit';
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
  /** Everything in this database is made up, and World Guide's backend is left alone (see liveBackend). */
  demoData: boolean;
  mask: Masker;
  can: (p: Permission) => boolean;
  /** Runs a dashboard query, or reuses its result while the data hasn't changed (cache.ts). */
  cached: Cached;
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

interface SessionRow extends RawWithRole {
  privacy_mode: boolean;
  expires_at: Date;
  last_seen_at: Date;
  data_version: number;
  demo_data: boolean;
}

/**
 * Everything a request needs to know before it does anything else, in one round trip: the session, the
 * admin and their roles, how new the data is (cache.ts), and whether this is a demo database.
 */
const SESSION_SQL = `
  select a.*, s.privacy_mode, s.expires_at, s.last_seen_at,
         coalesce(array_agg(g.display_name order by g.display_name) filter (where g.id is not null), '{}') as group_names,
         array_remove(array_agg(g.role::text), null) as group_roles,
         (select version from data_version) as data_version,
         exists (select 1 from console_settings where key = 'demo_data') as demo_data
    from sessions s
    join admins a on a.id = s.admin_id
    left join admin_group_members m on m.admin_id = a.id
    left join admin_groups g on g.id = m.group_id
   where s.id_hash = $1
   group by s.id_hash, a.id`;

/** Resolves the current admin. Cached per request. Returns null for any invalid or expired session. */
export const getSession = cache(async (): Promise<Session | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const idHash = sha256(token);
  const row = await one<SessionRow>(SESSION_SQL, [idHash]);
  if (!row) return null;
  const { privacy_mode, expires_at, last_seen_at, data_version, demo_data, ...rest } = row;
  const admin = withEffectiveRole(rest);
  const now = Date.now();
  const expired = expires_at.getTime() < now || last_seen_at.getTime() + IDLE_TTL_MS < now;
  // Deprovisioned in Entra (SCIM active=false) or lost every role: the session dies immediately.
  // A demo persona only ever gets to see demo data (see demoSignInOpen).
  if (expired || !admin.active || !admin.effective_role || (admin.source === 'demo' && !demo_data)) {
    await query('delete from sessions where id_hash = $1', [idHash]);
    return null;
  }
  if (now - last_seen_at.getTime() > TOUCH_EVERY_MS) {
    await query('update sessions set last_seen_at = now() where id_hash = $1', [idHash]);
  }
  const role = admin.effective_role;
  const privacyLocked = config.forcePrivacyMode || !can(role, 'pii:reveal');
  const privacy = privacyLocked || privacy_mode;
  return {
    idHash,
    admin,
    role,
    privacy,
    privacyLocked,
    demoData: demo_data,
    mask: masker(privacy),
    can: (p) => can(role, p),
    cached: cachedFor(data_version, now),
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

/**
 * For what opening a page writes down. In the public demo there is a limit to it, or one visitor could
 * bury everyone else's entries by opening the same page over and over.
 */
export async function auditView(session: Session, entry: Parameters<typeof auditAs>[1]) {
  if (await allowRequest('view')) await auditAs(session, entry);
}

async function denied(session: Session, permission: Permission, where: string) {
  await auditView(session, {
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
