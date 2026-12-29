import { Suspense } from 'react';
import Link from 'next/link';
import { requireSession } from '@/lib/session';
import { config } from '@/lib/config';
import { ROLE_LABEL } from '@/lib/rbac';
import { adminLabel } from '@/lib/admins';
import { mask } from '@/lib/mask';
import { SidebarNav, TabBar, type NavItem } from '@/components/NavLinks';
import { TopBar } from '@/components/TopBar';
import { SearchButton, SearchHost, SearchTab } from '@/components/Search';
import { SpeedMeter } from '@/components/SpeedMeter';
import { ConsoleShown } from '@/components/ConsoleMemory';
import { IntroGate } from '@/components/IntroGate';
import { PublicDemoBanner } from '@/components/PublicDemoBanner';
import { PrivacyToggle } from '@/components/PrivacyToggle';
import { Avatar } from '@/components/Avatar';
import { BrandMark, IconBell, IconCalendar, IconChart, IconCoin, IconCompass, IconFlame, IconFunnel, IconGauge, IconGear, IconList, IconLogout, IconPlug, IconPulse, IconShield, IconStack, IconUsers } from '@/components/Icons';
import { SignOutForm } from '@/components/SignOutForm';
import { ErrorReady } from './error';

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const tabs: NavItem[] = [
    { href: '/', label: 'Overview', icon: <IconChart /> },
    { href: '/discover', label: 'Discover', icon: <IconCompass /> },
    { href: '/performance', label: 'Performance', icon: <IconPulse /> },
    { href: '/users', label: 'Users', icon: <IconUsers /> },
  ];
  // On phones the rest is reached from Settings and from search, which keeps the tab bar at four tabs.
  const main: NavItem[] = [...tabs, { href: '/funnels', label: 'Funnels', icon: <IconFunnel /> }, { href: '/tokens', label: 'Tokens', icon: <IconCoin /> }, { href: '/risk', label: 'Risk', icon: <IconGauge /> }, { href: '/guides', label: 'Manual guides', icon: <IconStack /> }];
  const manage: NavItem[] = [
    { href: '/connections', label: 'Connections', icon: <IconPlug /> },
    { href: '/admins', label: 'Admins', icon: <IconShield /> },
    ...(session.can('audit:read') ? [{ href: '/audit', label: 'Audit', icon: <IconList /> }] : []),
    { href: '/settings', label: 'Settings', icon: <IconGear /> },
  ];
  const words: Record<string, string> = {
    '/': 'home spend cost money credits elevenlabs jobs', '/performance': 'speed latency traces slow errors 10x', '/users': 'people accounts trial',
    '/funnels': 'funnel trial drop off stop leave retention steps buttons clicks journey visitors sign up favorites lists search analytics',
    '/tokens': 'limit limits monthly budget usage prices cached saved new cost per user',
    '/risk': 'fraud bots score suspicious block ban captcha abuse cheat points',
    '/guides': 'batch batches bulk by hand made written ahead prepared cities',
    '/connections': 'api database mcp services keys health', '/admins': 'roles groups scim', '/audit': 'log history', '/settings': 'sync scim sso entra privacy sign out',
  };
  const pages = [
    ...main, ...manage,
    { href: '/discover', label: 'Trending places', icon: <IconFlame /> },
    { href: '/discover?show=events', label: 'Events at places', icon: <IconCalendar /> },
    { href: '/discover?show=alerts', label: 'Walking alerts', icon: <IconBell /> },
  ].map((p) => ({ ...p, words: words[p.href] }));

  const name = adminLabel(session.admin);
  const shownName = session.privacy ? mask(name, 'name') : name;
  const lockReason = config.forcePrivacyMode ? 'Locked on by the server (FORCE_PRIVACY_MODE)' : 'Viewers always see masked data';

  return (
    <div className="shell" data-intro="">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><BrandMark /></span>
          World Guide
        </div>
        <SearchButton />
        <nav aria-label="Main" className="stack" style={{ gap: 2 }}><SidebarNav items={main} /></nav>
        <div className="nav-group" id="nav-manage">Manage</div>
        <nav aria-labelledby="nav-manage" className="stack" style={{ gap: 2 }}><SidebarNav items={manage} /></nav>
        <div className="nav-spacer" />
        <div className="me">
          <Avatar id={session.admin.id} name={shownName} />
          <div className="me-text">
            <strong>{shownName}</strong>
            <span className="caption">{ROLE_LABEL[session.role]}</span>
          </div>
          <SignOutForm>
            <button className="btn plain" aria-label="Sign out" title="Sign out"><IconLogout /></button>
          </SignOutForm>
        </div>
      </aside>
      <div className="main">
        <TopBar>
          <PrivacyToggle on={session.privacy} locked={session.privacyLocked} reason={lockReason} />
          <Link href="/settings" className="avatar-link" aria-label="Settings and account"><Avatar id={session.admin.id} name={shownName} /></Link>
        </TopBar>
        <main className="content">
          <PublicDemoBanner />
          {children}
        </main>
      </div>
      <TabBar items={tabs} search={<SearchTab />} />
      <SearchHost pages={pages} />
      <IntroGate />
      <ConsoleShown />
      <ErrorReady />
      <Suspense><SpeedMeter /></Suspense>
    </div>
  );
}
