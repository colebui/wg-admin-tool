'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

const TITLES: [string, string][] = [
  ['/discover', 'Discover'], ['/performance', 'Performance'], ['/users', 'App users'], ['/connections', 'Connections'],
  ['/admins', 'Admins & roles'], ['/audit', 'Audit log'], ['/settings', 'Settings'], ['/', 'Overview'],
];

/** Floating controls over the page. The page's title appears here, small, once the large one has scrolled away. */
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
      <span className="topbar-title" aria-hidden>{title}</span>
      {children}
    </header>
  );
}
