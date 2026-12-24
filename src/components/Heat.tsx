import type { CSSProperties } from 'react';
import { IconFlame } from './Icons';

export interface Heat {
  label: string;
  color: string;
}

/** The badge people see in the app: a flame and a word, never the color alone. */
export function HeatBadge({ heat }: { heat: Heat | null }) {
  if (!heat) return <span className="badge">Steady</span>;
  return <span className="badge heat" style={{ '--heat': heat.color } as CSSProperties}><IconFlame /> {heat.label}</span>;
}

/** The hot meter: how full it is says the score, its color says the level. */
export function HeatMeter({ score, heat }: { score: number; heat: Heat | null }) {
  return (
    <span className="hot-score">
      <span className="meter heat" style={{ '--heat': heat?.color ?? 'var(--series-other)' } as CSSProperties} aria-hidden><span style={{ width: `${score}%` }} /></span>
      <b aria-label={`Hot meter ${Math.round(score)} of 100`}>{Math.round(score)}</b>
    </span>
  );
}

/** A small line of daily scores, always on the same 0 to 100 scale so rows can be compared. */
export function Sparkline({ points, color, width = 132, height = 34, label }: { points: number[]; color: string; width?: number; height?: number; label: string }) {
  if (points.length < 2) return <span className="caption">New</span>;
  const pad = 5; // room for the dot at the end
  const x = (i: number) => pad + (i / (points.length - 1)) * (width - pad * 2);
  const y = (v: number) => height - pad - (Math.max(0, Math.min(100, v)) / 100) * (height - pad * 2);
  const line = points.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <path className="wash" d={`${line}V${height - pad}H${pad}Z`} style={{ fill: color }} />
      <path d={line} style={{ stroke: color }} />
      <circle cx={x(points.length - 1)} cy={y(points.at(-1)!)} r={4} style={{ fill: color, stroke: 'var(--surface)', strokeWidth: 2 }} />
    </svg>
  );
}
