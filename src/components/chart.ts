// What the charts share: measuring, round axis steps, day labels, and moving through days by pointer or keyboard.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

/** A round tick step (1, 2, 2.5 or 5 x 10^n) giving about four gridlines. */
export function niceStep(max: number, fallback = 1) {
  const raw = max > 0 ? max / 4 : fallback / 4;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / exp;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * exp;
}

/** The axis top and its ticks for a peak value. */
export function axis(peak: number, fallback = 1, whole = false) {
  const step = whole ? Math.max(1, Math.ceil(niceStep(peak, fallback))) : niceStep(peak, fallback);
  const max = Math.max(step, Math.ceil(peak / step) * step);
  return { step, max, ticks: Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step) };
}

export const dayLabel = (day: string, long = false) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(long ? { weekday: 'short' } : {}), timeZone: 'UTC' });

/**
 * Draws at the container's real size, so labels stay 11px on a phone instead of shrinking with the picture.
 * The arguments are what the server draws at, before anything can be measured.
 */
export function useSize(width: number, height: number) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width, height });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const width = Math.max(280, Math.round(entry!.contentRect.width));
      const height = Math.max(180, Math.round(entry!.contentRect.height));
      setSize((s) => (s.width === width && s.height === height ? s : { width, height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [box, size.width, size.height] as const;
}

/** The day being read, from the pointer (by position, so nobody has to hit a thin mark) or the arrow keys. */
export function useDay(count: number, dayAt: (x: number) => number, width: number) {
  const chart = useRef<SVGSVGElement>(null);
  const [day, setDay] = useState<number | null>(null);
  const reading = day !== null;
  // After a tap the numbers stay, to be read without a finger in the way, until the next tap somewhere else.
  useEffect(() => {
    if (!reading) return;
    const elsewhere = (e: Event) => !chart.current?.contains(e.target as Node) && setDay(null);
    document.addEventListener('pointerdown', elsewhere);
    return () => document.removeEventListener('pointerdown', elsewhere);
  }, [reading]);
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setDay(clamp(dayAt(((e.clientX - rect.left) / rect.width) * width)));
  };
  return {
    day: day === null || day >= count ? null : day,
    on: {
      ref: chart,
      tabIndex: 0,
      onPointerMove: point,
      onPointerDown: point,
      onPointerLeave: (e: PointerEvent<SVGSVGElement>) => e.pointerType === 'mouse' && setDay(null), // a finger "leaves" when it lifts
      onPointerCancel: () => setDay(null), // the finger went on to scroll the page
      onFocus: (e: { currentTarget: SVGSVGElement }) => e.currentTarget.matches(':focus-visible') && setDay(count - 1),
      onBlur: () => setDay(null),
      onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
        const next = { ArrowLeft: (day ?? count) - 1, ArrowRight: (day ?? -1) + 1, Home: 0, End: count - 1 }[e.key];
        if (e.key === 'Escape') setDay(null);
        if (next === undefined) return;
        e.preventDefault();
        setDay(clamp(next));
      },
    },
  };
}
