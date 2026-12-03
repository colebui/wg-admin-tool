'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

const TITLES: [string, string][] = [['/users', 'App users'], ['/admins', 'Admins & roles'], ['/audit', 'Audit log'], ['/settings', 'Settings'], ['/', 'Overview']];

/** Translucent bar; the compact title fades in once the large title scrolls away (like a UINavigationBar). */
export function TopBar({ children }: { children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 40);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  const title = TITLES.find(([p]) => (p === '/' ? pathname === '/' : pathname.startsWith(p)))?.[1] ?? '';
  return (
    <header className="topbar" data-scrolled={scrolled}>
      <span className="topbar-title">{title}</span>
      {children}
    </header>
  );
}
