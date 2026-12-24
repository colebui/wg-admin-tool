import { changeBy, pctChange } from '@/lib/format';
import { IconArrowDown, IconArrowUp } from './Icons';

/** How a figure moved since the period before. Rates compare in points, everything else in percent. */
export function Delta({ current, previous, upIsGood = false, points = false }: { current: number | null; previous: number | null; upIsGood?: boolean; points?: boolean }) {
  const change = current === null || previous === null ? null : points ? current - previous : pctChange(current, previous);
  if (change === null) return <span className="stat-delta flat">No prior data</span>;
  if (Math.abs(change) < 0.005) return <span className="stat-delta flat">No change</span>;
  const up = change > 0;
  const Arrow = up ? IconArrowUp : IconArrowDown;
  return (
    <span className={`stat-delta ${up === upIsGood ? 'good' : 'bad'}`}>
      <Arrow width={12} height={12} />
      {points ? `${Math.abs(change * 100).toFixed(1)} pts` : changeBy(change)} <span className="muted" style={{ fontWeight: 500 }}>vs prior</span>
    </span>
  );
}
