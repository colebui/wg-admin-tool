'use client';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { FastLink, LinkPending } from './FastLink';

export interface NavItem {
  href: string;
  label: string;
  icon: ReactNode;
}

const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`));

export function SidebarNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return items.map((it) => (
    <FastLink key={it.href} href={it.href} className="nav-item" aria-current={isActive(pathname, it.href) ? 'page' : undefined}>
      {it.icon}
      {it.label}
      <LinkPending />
    </FastLink>
  ));
}

/** The phone tab bar: the main screens in one glass capsule, search in its own circle beside it. */
export function TabBar({ items, search }: { items: NavItem[]; search: ReactNode }) {
  const pathname = usePathname();
  return (
    <nav className="tabbar" aria-label="Sections">
      <div className="tabs glass">
        {items.map((it) => (
          <FastLink key={it.href} href={it.href} className="tab" aria-current={isActive(pathname, it.href) ? 'page' : undefined}>
            {it.icon}
            {it.label}
          </FastLink>
        ))}
      </div>
      {search}
    </nav>
  );
}
