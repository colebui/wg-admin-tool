import type { CSSProperties } from 'react';
import { IconFlame } from './Icons';

export interface Heat {
  label: string;
  color: string;
}

/** The badge people see in the app: a flame and a word, never the color alone. */
export function HeatBadge({ heat }: { heat: Heat | null }) {
  if (!heat) return <span className="badge">Not shown</span>;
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

/** One day's score, and how many days ago that was. */
export interface SparkPoint {
  ago: number;
  score: number;
}
const SPARK_DAYS = 30;

/** A small line of daily scores. Always the last 30 days and always 0 to 100, so rows can be compared. */
export function Sparkline({ points, color, width = 132, height = 34, label }: { points: SparkPoint[]; color: string; width?: number; height?: number; label: string }) {
  if (points.length < 2) return <span className="caption">New</span>;
  const pad = 5; // room for the dot at the end
  const x = (p: SparkPoint) => pad + (1 - Math.min(p.ago, SPARK_DAYS) / SPARK_DAYS) * (width - pad * 2);
  const y = (p: SparkPoint) => height - pad - (Math.max(0, Math.min(100, p.score)) / 100) * (height - pad * 2);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)},${y(p).toFixed(1)}`).join('');
  const last = points.at(-1)!;
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label}>
      <path className="wash" d={`${line}V${height - pad}H${x(points[0]!).toFixed(1)}Z`} style={{ fill: color }} />
      <path d={line} style={{ stroke: color }} />
      <circle cx={x(last)} cy={y(last)} r={4} style={{ fill: color, stroke: 'var(--surface)', strokeWidth: 2 }} />
    </svg>
  );
}
