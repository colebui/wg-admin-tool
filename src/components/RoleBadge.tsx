import { ROLE_LABEL, type Role } from '@/lib/rbac';

export function RoleBadge({ role }: { role: Role | null }) {
  if (!role) return <span className="badge">No access</span>;
  return <span className={`badge ${role}`}>{ROLE_LABEL[role]}</span>;
}
