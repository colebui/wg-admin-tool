import { one, tx, type Queryable } from './db';
import { getAdmin, ownersLeft, type AdminWithRole } from './admins';
import { recordAudit } from './audit';
import type { RequestMeta } from './request';

export interface IdentityClaims {
  tenantId: string;
  objectId: string;
  email: string | null; // the UPN (preferred_username), never the token's `email` claim
  name: string | null;
}

export type SignInResult =
  | { ok: true; admin: AdminWithRole; linked: boolean; created: boolean }
  | { ok: false; reason: 'not_provisioned' | 'inactive' | 'no_role' };

export interface SignInPolicy {
  bootstrapOwners: string[];
  allowJit: boolean;
}

/**
 * Maps a verified Entra identity to a console admin.
 * Lookup order: previously linked subject, then SCIM externalId == objectId, then userName/email.
 * Every outcome, including refusals, is written to the audit log in the same transaction.
 */
export async function signInWithIdentity(
  id: IdentityClaims,
  policy: SignInPolicy,
  meta: RequestMeta,
): Promise<SignInResult> {
  const subject = `${id.tenantId}:${id.objectId}`;
  const email = id.email?.toLowerCase() ?? null;
  const isBootstrap = Boolean(email && policy.bootstrapOwners.includes(email));

  return tx(async (db) => {
    const audit = (action: string, outcome: 'success' | 'denied', adminId: string | null, details: Record<string, unknown>) =>
      recordAudit(
        {
          actorType: 'admin',
          actorId: adminId,
          actorName: id.name ?? email,
          action,
          outcome,
          targetType: 'admin',
          targetId: adminId,
          targetName: email,
          ip: meta.ip,
          userAgent: meta.userAgent,
          details: { method: 'entra_oidc', oid: id.objectId, tid: id.tenantId, ...details },
        },
        db,
      );

    let row = await findAdmin(db, subject, id.objectId, email);
    let created = false;
    let linked = false;

    if (!row) {
      if (!isBootstrap && !policy.allowJit) {
        await audit('auth.login', 'denied', null, { reason: 'not_provisioned' });
        return { ok: false, reason: 'not_provisioned' } as const;
      }
      row = await one<{ id: string; active: boolean; oidc_subject: string | null; role: string | null }>(
        `insert into admins (oidc_subject, user_name, email, display_name, role, source)
         values ($1, $2, $2, $3, $4, $5) returning id, active, oidc_subject, role`,
        [subject, email ?? subject, id.name, isBootstrap ? 'owner' : null, isBootstrap ? 'bootstrap' : 'jit'],
        db,
      );
      created = true;
    }
    if (!row) throw new Error('admin insert failed');

    if (!row.active) {
      await audit('auth.login', 'denied', row.id, { reason: 'inactive' });
      return { ok: false, reason: 'inactive' } as const;
    }
    if (!row.oidc_subject) {
      await db.query('update admins set oidc_subject = $1, updated_at = now() where id = $2', [subject, row.id]);
      linked = true;
    }
    // A role someone gave this account by hand stays, unless nobody is left who could change it.
    if (isBootstrap && row.role !== 'owner' && (!row.role || !(await ownersLeft(db)).length)) {
      await db.query(`update admins set role = 'owner', updated_at = now() where id = $1`, [row.id]);
    }

    const admin = await getAdmin(row.id, db);
    if (!admin?.effective_role) {
      await audit('auth.login', 'denied', row.id, { reason: 'no_role' });
      return { ok: false, reason: 'no_role' } as const;
    }
    await audit('auth.login', 'success', admin.id, { role: admin.effective_role, linked, created, bootstrap: isBootstrap });
    return { ok: true, admin, linked, created } as const;
  });
}

async function findAdmin(db: Queryable, subject: string, objectId: string, email: string | null) {
  type Row = { id: string; active: boolean; oidc_subject: string | null; role: string | null };
  const cols = 'id, active, oidc_subject, role';
  return (
    (await one<Row>(`select ${cols} from admins where oidc_subject = $1`, [subject], db)) ??
    (await one<Row>(`select ${cols} from admins where external_id = $1 and oidc_subject is null`, [objectId], db)) ??
    (email
      ? await one<Row>(
          `select ${cols} from admins where (lower(user_name) = $1 or lower(email) = $1) and oidc_subject is null`,
          [email],
          db,
        )
      : undefined)
  );
}
