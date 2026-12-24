'use client';
import { useEffect, useRef, useState } from 'react';
import { num, usd } from '@/lib/format';

/** A number that runs to its new value when it changes (another date range, say). It never makes a page wait. */
export function CountUp({ value, format = 'int', duration = 420 }: { value: number; format?: 'usd' | 'int'; duration?: number }) {
  const [shown, setShown] = useState(value);
  const from = useRef(value);
  useEffect(() => {
    const a = from.current;
    from.current = value;
    if (a === value) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(value);
      return;
    }
    const start = performance.now();
    let raf = requestAnimationFrame(function tick(t: number) {
      const p = Math.min(1, Math.max(0, (t - start) / duration));
      setShown(a + (value - a) * (1 - Math.pow(1 - p, 4)));
      if (p < 1) raf = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <span>{format === 'usd' ? usd(shown) : num(Math.round(shown))}</span>;
}
