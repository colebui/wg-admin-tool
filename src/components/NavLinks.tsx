'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
  /** false keeps the item out of the phone tab bar (5 slots, like iOS); it stays in the sidebar. */
  tab?: boolean;
}

const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

export function SidebarNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <>
      {items.map((it) => (
        <Link key={it.href} href={it.href} className="nav-item" aria-current={isActive(pathname, it.href) ? 'page' : undefined}>
          {it.icon}
          {it.label}
        </Link>
      ))}
    </>
  );
}

export function TabBar({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav className="tabbar" aria-label="Sections">
      {items.filter((it) => it.tab !== false).slice(0, 5).map((it) => (
        <Link key={it.href} href={it.href} className="tab" aria-current={isActive(pathname, it.href) ? 'page' : undefined}>
          {it.icon}
          {it.label}
        </Link>
      ))}
    </nav>
  );
}
