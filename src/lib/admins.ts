import { one, query, type Queryable } from './db';
import { highestRole, type Role } from './rbac';
import { getSetting } from './settings';

export interface AdminRow {
  id: string;
  external_id: string | null;
  oidc_subject: string | null;
  user_name: string;
  display_name: string | null;
  given_name: string | null;
  family_name: string | null;
  email: string | null;
  title: string | null;
  active: boolean;
  role: Role | null;
  source: 'scim' | 'bootstrap' | 'jit' | 'demo';
  last_login_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export interface AdminWithRole extends AdminRow {
  effective_role: Role | null;
  group_names: string[];
}

/** Effective role = highest of the direct role and every mapped group the admin belongs to. */
const WITH_ROLE_SQL = `
  select a.*,
         coalesce(array_agg(g.display_name order by g.display_name) filter (where g.id is not null), '{}') as group_names,
         array_remove(array_agg(g.role::text), null) as group_roles -- ::text because node-pg can't parse enum arrays
    from admins a
    left join admin_group_members m on m.admin_id = a.id
    left join admin_groups g on g.id = m.group_id
`;

export type RawWithRole = AdminRow & { group_names: string[]; group_roles: Role[] };

export function withEffectiveRole(row: RawWithRole): AdminWithRole {
  const { group_roles, ...rest } = row;
  return { ...rest, effective_role: row.active ? highestRole([row.role, ...group_roles]) : null };
}

export async function getAdmin(id: string, db?: Queryable): Promise<AdminWithRole | undefined> {
  const row = await one<RawWithRole>(`${WITH_ROLE_SQL} where a.id = $1 group by a.id`, [id], db);
  return row && withEffectiveRole(row);
}

export async function listAdmins(db?: Queryable): Promise<AdminWithRole[]> {
  const rows = await query<RawWithRole>(
    `${WITH_ROLE_SQL} group by a.id order by a.active desc, coalesce(a.display_name, a.user_name)`,
    [],
    db,
  );
  return rows.map(withEffectiveRole);
}

/**
 * A demo persona in a database that isn't marked as a demo, say from before the console got real data. Personas
 * need no password, so here they have no way in: no button (demo-login.ts), and no session that still works.
 */
export const shutOut = (a: Pick<AdminRow, 'source'>, demoData: boolean) => a.source === 'demo' && !demoData;

/** Owners who can sign in. */
export async function ownersLeft(db?: Queryable): Promise<AdminWithRole[]> {
  const demo = Boolean(await getSetting('demo_data', db));
  return (await listAdmins(db)).filter((a) => a.effective_role === 'owner' && !shutOut(a, demo));
}

export interface GroupRow {
  id: string;
  external_id: string | null;
  display_name: string;
  role: Role | null;
  member_count: number;
  created_at: Date;
}

export async function listGroups(db?: Queryable): Promise<GroupRow[]> {
  return query<GroupRow>(
    `select g.*, count(m.admin_id)::int as member_count
       from admin_groups g left join admin_group_members m on m.group_id = g.id
      group by g.id order by g.display_name`,
    [],
    db,
  );
}

export const adminLabel = (a: Pick<AdminRow, 'display_name' | 'user_name'>) => a.display_name || a.user_name;
