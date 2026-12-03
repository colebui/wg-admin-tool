'use client';
import { useEffect, useRef, useState } from 'react';

type Format = 'usd' | 'int';
const fmt = (n: number, f: Format) =>
  f === 'usd'
    ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)
    : new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(n);

/** Animates a number from its previous value with an ease-out curve. Respects reduced motion. */
export function CountUp({ value, format = 'int', duration = 900 }: { value: number; format?: Format; duration?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(0);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      setShown(a + (value - a) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else from.current = value;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span>{fmt(shown, format)}</span>;
}
