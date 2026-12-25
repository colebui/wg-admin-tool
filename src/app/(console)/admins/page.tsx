import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { listAdmins, listGroups, adminLabel, shutOut, type AdminWithRole } from '@/lib/admins';
import { PERMISSIONS, ROLES, ROLE_LABEL, can, type Permission } from '@/lib/rbac';
import { ago } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { RoleBadge } from '@/components/RoleBadge';
import { AdminRoleForm, GroupRoleForm, RevokeSessionsForm, Locked } from '@/components/ActionForms';
import { IconCheck, IconChevron, IconUsers } from '@/components/Icons';

export const metadata = { title: 'Admins & roles' };

const SOURCE_LABEL = { scim: 'SCIM', bootstrap: 'Bootstrap', jit: 'Just-in-time', demo: 'Demo' } as const;

export default async function AdminsPage() {
  const session = await requirePagePermission('admins:read', '/admins');
  // Always asked again, never from memory: who has which role has to be right the moment it changes.
  const [all, groups] = await Promise.all([listAdmins(), listGroups()]);
  const leftover = (a: AdminWithRole) => shutOut(a, session.demoData);
  const admins = [...all.filter((a) => !leftover(a)), ...all.filter(leftover)];
  const p = session.privacy;
  const canWrite = session.can('admins:write');

  return (
    <>
      <PageHead title="Admins & roles" about="People are provisioned from Microsoft Entra ID over SCIM. Their role comes from the Entra groups they’re in, or from a role set directly here. The highest one wins." />

      <h2 className="section-label enter" style={{ '--i': 1 } as CSSProperties}>Admins · {admins.filter((a) => a.active && !leftover(a)).length} active</h2>
      <div className="list enter" style={{ '--i': 1 } as CSSProperties}>
        {admins.map((a) => {
          const name = adminLabel(a);
          return (
            <details key={a.id} className="admin-row">
              <summary className={`list-row indent${a.active && !leftover(a) ? '' : ' off'}`}>
                <Avatar id={a.id} name={p ? session.mask(name, 'name') : name} />
                <div className="list-main">
                  <strong><Sensitive value={a.display_name ?? a.user_name} kind="name" privacy={p} />{a.id === session.admin.id ? <span className="footnote"> (you)</span> : null}</strong>
                  <span className="footnote">
                    <Sensitive value={a.user_name} kind="email" privacy={p} />
                    {a.title ? ` · ${a.title}` : ''} · {a.last_login_at ? `signed in ${ago(a.last_login_at)}` : 'never signed in'}
                  </span>
                </div>
                <span className="badge hide-phone">{SOURCE_LABEL[a.source]}</span>
                {leftover(a) ? <span className="badge bad">Can’t sign in</span> : !a.active ? <span className="badge bad">Deactivated</span> : <RoleBadge role={a.effective_role} />}
                <IconChevron className="chev disclosure" />
              </summary>
              <div style={{ padding: '4px 16px 16px 62px' }} className="stack">
                <div className="footnote">
                  Added by: {SOURCE_LABEL[a.source]} · Direct role: <strong>{a.role ? ROLE_LABEL[a.role] : 'none'}</strong> · Groups: {a.group_names.length ? a.group_names.join(', ') : 'none'}
                  {a.external_id ? <> · Entra id <span className="mono"><Sensitive value={a.external_id} kind="id" privacy={p} /></span></> : null}
                </div>
                {leftover(a) ? (
                  <p className="footnote">A made-up person from the demo. They need no password, so they only work in a console with made-up data.</p>
                ) : canWrite ? (
                  a.active ? (
                    <div className="row wrap" style={{ gap: 14 }}>
                      <AdminRoleForm adminId={a.id} role={a.role} />
                      <RevokeSessionsForm adminId={a.id} />
                    </div>
                  ) : (
                    <p className="footnote">Deactivated in Entra ID. Reactivate the user there; SCIM will restore access.</p>
                  )
                ) : (
                  <Locked text="Only owners can change roles." />
                )}
              </div>
            </details>
          );
        })}
      </div>

      <h2 className="section-label enter" style={{ marginTop: 28, '--i': 2 } as CSSProperties}>Entra groups → console roles</h2>
      <div className="list enter" style={{ '--i': 2 } as CSSProperties}>
        {groups.map((g) => (
          <div key={g.id} className="list-row indent group-row">
            <span className="tile"><IconUsers /></span>
            <div className="list-main">
              <strong>{g.display_name}</strong>
              <span className="footnote">{g.member_count} member{g.member_count === 1 ? '' : 's'} · pushed by SCIM</span>
            </div>
            {canWrite ? <GroupRoleForm groupId={g.id} role={g.role} /> : <RoleBadge role={g.role} />}
          </div>
        ))}
        {groups.length === 0 ? <div className="empty">No groups yet. Assign groups to the enterprise app in Entra ID and they’ll appear here after the next provisioning cycle.</div> : null}
      </div>

      <h2 className="section-label enter" style={{ marginTop: 28, '--i': 3 } as CSSProperties}>What each role can do</h2>
      <div className="card enter" style={{ '--i': 3 } as CSSProperties}>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Permission</th>{ROLES.map((r) => <th key={r} className="r" style={r === session.role ? { color: 'var(--accent-text)' } : undefined}>{ROLE_LABEL[r]}{r === session.role ? <span className="hide-phone"> (you)</span> : null}</th>)}</tr>
            </thead>
            <tbody>
              {(Object.keys(PERMISSIONS) as Permission[]).map((perm) => (
                <tr key={perm}>
                  <td>{PERMISSIONS[perm].label} <span className="caption mono">{perm}</span></td>
                  {ROLES.map((r) => (
                    <td key={r} className="r">{can(r, perm) ? <IconCheck width={16} height={16} style={{ color: 'var(--good)' }} aria-label="yes" /> : <span className="muted">—</span>}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
