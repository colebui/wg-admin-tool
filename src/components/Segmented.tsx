'use client';
import Link from 'next/link';
import type { CSSProperties } from 'react';

/** iOS segmented control. Options are links (so state lives in the URL); the thumb slides between them. */
export function Segmented({ options, value, label }: { options: { value: string; label: string; href: string }[]; value: string; label: string }) {
  const index = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <nav className="segmented" aria-label={label} style={{ '--count': options.length, '--index': index } as CSSProperties}>
      <span className="thumb" aria-hidden />
      {options.map((o) => (
        <Link key={o.value} href={o.href} aria-current={o.value === value ? 'true' : undefined} scroll={false} replace>
          {o.label}
        </Link>
      ))}
    </nav>
  );
}
