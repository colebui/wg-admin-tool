'use client';
import { useState, type CSSProperties } from 'react';
import { FastLink } from './FastLink';

/**
 * iOS segmented control. Options are links, so what's picked lives in the address. The thumb moves on the
 * click itself and doesn't wait for the page.
 */
export function Segmented({ options, value, label }: { options: { value: string; label: string; href: string }[]; value: string; label: string }) {
  const [state, setState] = useState({ value, picked: value });
  if (state.value !== value) setState({ value, picked: value }); // the page caught up, or went somewhere else
  const index = Math.max(0, options.findIndex((o) => o.value === state.picked));
  return (
    <nav className="segmented" aria-label={label} style={{ '--count': options.length, '--index': index } as CSSProperties}>
      <span className="thumb" aria-hidden />
      {options.map((o) => (
        <FastLink key={o.value} href={o.href} aria-current={o.value === state.picked ? 'true' : undefined} scroll={false} replace onNavigate={() => setState({ value, picked: o.value })}>
          {o.label}
        </FastLink>
      ))}
    </nav>
  );
}
