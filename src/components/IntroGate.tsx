'use client';
import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

/**
 * Lets the entrance animation (globals.css, "[data-intro]") play once, when the console is opened. After
 * that, or as soon as someone goes to another page, pages just appear.
 */
export function IntroGate() {
  const pathname = usePathname();
  useEffect(() => {
    const end = () => document.querySelector('.shell[data-intro]')?.removeAttribute('data-intro');
    const t = setTimeout(end, 1100);
    return () => {
      clearTimeout(t);
      end();
    };
  }, [pathname]);
  return null;
}
