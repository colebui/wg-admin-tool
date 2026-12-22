'use client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';

export interface SpendPoint {
  day: string;
  openai: number;
  elevenlabs: number;
  google: number;
  anthropic: number;
  total: number;
}

const SERIES = [
  { key: 'openai', label: 'OpenAI', color: 'var(--series-1)' },
  { key: 'elevenlabs', label: 'ElevenLabs', color: 'var(--series-2)' },
  { key: 'google', label: 'Google Maps', color: 'var(--series-3)' },
  { key: 'anthropic', label: 'Anthropic', color: 'var(--series-4)' },
] as const;

const H = 240;
const PAD = { top: 10, right: 8, bottom: 26, left: 44 };
const GAP = 2; // surface gap between stacked segments
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 }).format(n);

/** A round tick step (1, 2, 2.5 or 5 x 10^n) giving about four gridlines. */
function niceStep(max: number) {
  const raw = max > 0 ? max / 4 : 0.25;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / exp;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * exp;
}

/** Rect with only the top corners rounded (data end), square on the baseline. */
function topRounded(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

const dayLabel = (d: string, long = false) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(long ? { weekday: 'short' } : {}), timeZone: 'UTC' });

/** Daily spend as stacked columns by provider, with a hover tooltip and a legend. */
export function SpendChart({ data, series = SERIES.map((s) => s.key) }: { data: SpendPoint[]; series?: readonly string[] }) {
  const [hover, setHover] = useState<number | null>(null);
  // Draw at the container's real width so tick labels stay 11px on phones instead of scaling down.
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(760);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(280, Math.round(entry!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const shown = SERIES.filter((s) => series.includes(s.key));
  const peak = Math.max(...data.map((d) => d.total), 0);
  const step = niceStep(peak);
  const max = Math.max(step, Math.ceil(peak / step) * step);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const band = innerW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(24, band * 0.7));
  const y = (v: number) => (v / max) * innerH;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const labelEvery = Math.ceil(data.length / Math.max(3, Math.floor(innerW / 90)));
  const hovered = hover === null ? null : data[hover];

  return (
    <div className="chart" ref={box}>
      {shown.length > 1 ? (
        <div className="legend" style={{ marginBottom: 10 }}>
          {shown.map((s) => (
            <span key={s.key}>
              <i className="swatch" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      ) : null}
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily spend by provider" onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + innerH - y(t)} y2={PAD.top + innerH - y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
            <text className="tick" x={PAD.left - 8} y={PAD.top + innerH - y(t) + 4} textAnchor="end">
              {t >= 1000 ? `$${(t / 1000).toFixed(1)}K` : `$${Number.isInteger(t) ? t : t.toFixed(step < 0.1 ? 2 : 1)}`}
            </text>
          </g>
        ))}
        {data.map((d, i) => {
          const x = PAD.left + i * band + (band - barW) / 2;
          let acc = 0;
          const segs = shown
            .map((s) => ({ ...s, v: d[s.key as keyof SpendPoint] as number }))
            .filter((s) => s.v > 0);
          return (
            <g key={d.day}>
              <rect className="col-hit" x={PAD.left + i * band} y={PAD.top} width={band} height={innerH} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={-1} />
              <g className="col" data-dim={hover !== null && hover !== i} style={{ '--i': i } as CSSProperties}>
                {segs.map((s, j) => {
                  const h = y(s.v);
                  const yTop = PAD.top + innerH - acc - h;
                  acc += h;
                  const gap = j > 0 ? GAP : 0;
                  const isTop = j === segs.length - 1;
                  const height = Math.max(0, h - gap);
                  if (height <= 0) return null;
                  return isTop ? (
                    <path key={s.key} className="bar" d={topRounded(x, yTop, barW, height, 4)} fill={s.color} style={{ '--i': i } as CSSProperties} />
                  ) : (
                    <rect key={s.key} className="bar" x={x} y={yTop} width={barW} height={height} fill={s.color} style={{ '--i': i } as CSSProperties} />
                  );
                })}
              </g>
              {i % labelEvery === 0 ? (
                <text className="tick" x={PAD.left + i * band + band / 2} y={H - 6} textAnchor="middle">
                  {dayLabel(d.day)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
      {hovered ? (
        <div
          className="tooltip"
          style={{
            left: `${((PAD.left + (hover! + 0.5) * band) / W) * 100}%`,
            top: 24,
            transform: `translateX(${hover! > data.length / 2 ? 'calc(-100% - 14px)' : '14px'})`,
          }}
        >
          <div className="headline" style={{ marginBottom: 6 }}>{dayLabel(hovered.day, true)}</div>
          {shown.map((s) => (
            <div className="row" key={s.key}>
              <span className="row" style={{ gap: 6 }}>
                <i className="swatch" style={{ background: s.color }} />
                {s.label}
              </span>
              <span className="num">{usd(hovered[s.key as keyof SpendPoint] as number)}</span>
            </div>
          ))}
          <div className="row" style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--line)', fontWeight: 600 }}>
            <span>Total</span>
            <span className="num">{usd(hovered.total)}</span>
          </div>
        </div>
      ) : null}
      <table className="sr-only">
        <caption>Daily spend</caption>
        <thead><tr><th>Day</th>{shown.map((s) => <th key={s.key}>{s.label}</th>)}<th>Total</th></tr></thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}><td>{d.day}</td>{shown.map((s) => <td key={s.key}>{usd(d[s.key as keyof SpendPoint] as number)}</td>)}<td>{usd(d.total)}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
