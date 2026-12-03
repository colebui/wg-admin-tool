import { ViewTransition } from 'react';
import { requireSession } from '@/lib/session';
import { config } from '@/lib/config';
import { ROLE_LABEL } from '@/lib/rbac';
import { adminLabel } from '@/lib/admins';
import { mask } from '@/lib/mask';
import { SidebarNav, TabBar, type NavItem } from '@/components/NavLinks';
import { TopBar } from '@/components/TopBar';
import { PublicDemoBanner } from '@/components/PublicDemoBanner';
import { PrivacyToggle } from '@/components/PrivacyToggle';
import { Avatar } from '@/components/Avatar';
import { IconChart, IconGear, IconGlobe, IconList, IconLogout, IconPulse, IconShield, IconUsers } from '@/components/Icons';
import { signOut } from '../actions';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const items: NavItem[] = [
    { href: '/', label: 'Overview', icon: <IconChart /> },
    { href: '/users', label: 'Users', icon: <IconUsers /> },
    { href: '/performance', label: 'Performance', icon: <IconPulse /> },
    // On phones Admins is reached from Settings, to keep the tab bar at five items.
    { href: '/admins', label: 'Admins', icon: <IconShield />, tab: false },
    ...(session.can('audit:read') ? [{ href: '/audit', label: 'Audit', icon: <IconList /> }] : []),
    { href: '/settings', label: 'Settings', icon: <IconGear /> },
  ];
  const name = adminLabel(session.admin);
  const shownName = session.privacy ? mask(name, 'name') : name;
  const lockReason = config.forcePrivacyMode
    ? 'Locked on by the server (FORCE_PRIVACY_MODE)'
    : 'Viewers always see masked data';

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><IconGlobe width={18} height={18} /></span>
          World Guide Admin
        </div>
        <SidebarNav items={items} />
        <div className="nav-spacer" />
        <div className="me">
          <Avatar id={session.admin.id} name={shownName} />
          <div className="me-text">
            <strong>{shownName}</strong>
            <span className="caption">{ROLE_LABEL[session.role]}</span>
          </div>
          <form action={signOut}>
            <button className="btn plain" aria-label="Sign out" title="Sign out"><IconLogout /></button>
          </form>
        </div>
      </aside>
      <div className="main">
        <TopBar>
          <PrivacyToggle on={session.privacy} locked={session.privacyLocked} reason={lockReason} />
        </TopBar>
        <ViewTransition default="page">
          <main className="content">
            <PublicDemoBanner />
            {children}
          </main>
        </ViewTransition>
      </div>
      <TabBar items={items} />
    </div>
  );
}
