'use client';
import { useEffect, useRef, useState } from 'react';

export interface LatencyPoint {
  day: string;
  p50: number | null;
  p95: number | null;
  requests: number;
  errors: number;
}

// p95 is the headline (accent); p50 is the quieter reference line, dashed so the two never rely on
// color alone. Both are labelled at their right end and in the legend.
const SERIES = [
  { key: 'p95', label: 'p95', color: 'var(--accent)', dash: undefined },
  { key: 'p50', label: 'Median', color: 'var(--muted)', dash: '4 4' },
] as const;

const H = 220;
const PAD = { top: 12, right: 54, bottom: 26, left: 44 };

const secs = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
const dayLabel = (d: string, long = false) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(long ? { weekday: 'short' } : {}), timeZone: 'UTC' });

function niceStep(max: number) {
  const raw = max > 0 ? max / 4 : 1000;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / exp;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * exp;
}

/** Daily p50 / p95 latency of guide generations, with a crosshair tooltip and a table for screen readers. */
export function LatencyChart({ data }: { data: LatencyPoint[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setW(Math.max(280, Math.round(entry!.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const peak = Math.max(0, ...data.map((d) => d.p95 ?? 0));
  const step = niceStep(peak);
  const max = Math.max(step, Math.ceil(peak / step) * step);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const xAt = (i: number) => PAD.left + (data.length <= 1 ? innerW / 2 : (i / (data.length - 1)) * innerW);
  const yAt = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => i * step);
  const labelEvery = Math.ceil(data.length / Math.max(3, Math.floor(innerW / 90)));

  // Break the line where a day has no generations instead of drawing through zero.
  const path = (key: 'p50' | 'p95') => {
    let d = '';
    let pen = false;
    data.forEach((p, i) => {
      const v = p[key];
      if (v === null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const lastIdx = (key: 'p50' | 'p95') => {
    for (let i = data.length - 1; i >= 0; i--) if (data[i]![key] !== null) return i;
    return -1;
  };

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const i = Math.round(((px - PAD.left) / innerW) * (data.length - 1));
    setHover(Math.max(0, Math.min(data.length - 1, i)));
  };
  const h = hover === null ? null : data[hover];

  return (
    <div className="chart" ref={box}>
      <div className="legend" style={{ marginBottom: 10 }}>
        {SERIES.map((s) => (
          <span key={s.key}>
            <i aria-hidden style={{ display: 'inline-block', width: 18, borderTop: `2px ${s.dash ? 'dashed' : 'solid'} ${s.color}` }} />
            {s.label}
          </span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily guide generation latency, median and p95" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={yAt(t)} y2={yAt(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
            <text className="tick" x={PAD.left - 8} y={yAt(t) + 4} textAnchor="end">{t === 0 ? '0' : secs(t)}</text>
          </g>
        ))}
        {data.map((d, i) => (i % labelEvery === 0 ? <text key={d.day} className="tick" x={xAt(i)} y={H - 6} textAnchor="middle">{dayLabel(d.day)}</text> : null))}
        {SERIES.map((s) => (
          <path key={s.key} className={`line${s.dash ? '' : ' draw'}`} d={path(s.key)} stroke={s.color} strokeDasharray={s.dash} pathLength={s.dash ? undefined : 1} />
        ))}
        {SERIES.map((s) => {
          const i = lastIdx(s.key);
          if (i < 0) return null;
          return <text key={s.key} className="tick" x={xAt(i) + 8} y={yAt(data[i]![s.key]!) + 4} style={{ fill: 'var(--text)' }}>{s.label}</text>;
        })}
        {h ? (
          <g>
            <line className="crosshair" x1={xAt(hover!)} x2={xAt(hover!)} y1={PAD.top} y2={PAD.top + innerH} />
            {SERIES.map((s) => (h[s.key] === null ? null : <circle key={s.key} className="dot" cx={xAt(hover!)} cy={yAt(h[s.key]!)} r={4.5} fill={s.color} />))}
          </g>
        ) : null}
      </svg>
      {h ? (
        <div
          className="tooltip"
          style={{
            left: `${(xAt(hover!) / W) * 100}%`,
            top: 30,
            transform: `translateX(${hover! > data.length / 2 ? 'calc(-100% - 14px)' : '14px'})`,
          }}
        >
          <div className="headline" style={{ marginBottom: 6 }}>{dayLabel(h.day, true)}</div>
          <div className="row"><span>p95</span><span className="num">{h.p95 === null ? '—' : secs(h.p95)}</span></div>
          <div className="row"><span>Median</span><span className="num">{h.p50 === null ? '—' : secs(h.p50)}</span></div>
          <div className="row" style={{ marginTop: 6, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
            <span>Requests</span><span className="num">{h.requests}{h.errors ? ` · ${h.errors} failed` : ''}</span>
          </div>
        </div>
      ) : null}
      <table className="sr-only">
        <caption>Daily guide generation latency</caption>
        <thead><tr><th>Day</th><th>Median</th><th>p95</th><th>Requests</th><th>Failed</th></tr></thead>
        <tbody>
          {data.map((d) => (
            <tr key={d.day}><td>{d.day}</td><td>{d.p50 === null ? '—' : secs(d.p50)}</td><td>{d.p95 === null ? '—' : secs(d.p95)}</td><td>{d.requests}</td><td>{d.errors}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
