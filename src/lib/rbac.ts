// Role-based access control. Roles are ordered: each role has every permission of the roles below it.
// The permission list is the single source of truth: pages, server actions and API routes all
// call can()/requirePermission() with one of these, and the Admins page renders this matrix.

export const ROLES = ['viewer', 'editor', 'owner'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  'spend:read': { label: 'View spending dashboard', minRole: 'viewer' },
  'appusers:read': { label: 'View app users and their usage', minRole: 'viewer' },
  'traces:read': { label: 'View backend performance traces', minRole: 'viewer' },
  'discover:read': { label: 'View trending places, events and walking alerts', minRole: 'viewer' },
  'connections:read': { label: 'View connected services and their health', minRole: 'viewer' },
  'admins:read': { label: 'View admins, groups and roles', minRole: 'viewer' },
  'appusers:write': { label: 'Change monthly limits and reset free trials', minRole: 'editor' },
  'events:write': { label: 'Hide events from the app and bring them back', minRole: 'editor' },
  'pii:reveal': { label: 'Turn off privacy mode (see unmasked data)', minRole: 'editor' },
  'audit:read': { label: 'View and export the audit log', minRole: 'editor' },
  'sync:run': { label: 'Run a World Guide sync now', minRole: 'editor' },
  'admins:write': { label: 'Change roles and group mappings', minRole: 'owner' },
  'tokens:manage': { label: 'Create and revoke SCIM tokens', minRole: 'owner' },
} as const satisfies Record<string, { label: string; minRole: Role }>;

export type Permission = keyof typeof PERMISSIONS;

export const roleRank = (role: Role | null | undefined) => (role ? ROLES.indexOf(role) : -1);

export function highestRole(roles: Iterable<Role | null | undefined>): Role | null {
  let best: Role | null = null;
  for (const r of roles) if (r && roleRank(r) > roleRank(best)) best = r;
  return best;
}

export function can(role: Role | null | undefined, permission: Permission): boolean {
  return roleRank(role) >= roleRank(PERMISSIONS[permission].minRole);
}

export function permissionsFor(role: Role | null | undefined): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}

export const ROLE_LABEL: Record<Role, string> = { viewer: 'Viewer', editor: 'Editor', owner: 'Owner' };
