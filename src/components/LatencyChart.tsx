'use client';
import { ChartFrame, Tooltip } from './ChartFrame';
import { axis, dayLabel, useDay, useSize } from './chart';

export interface LatencyPoint {
  day: string;
  p50: number | null;
  p95: number | null;
  requests: number;
  errors: number;
}

// p95 is the headline, in the accent. The median is quieter and dashed, so the two never rely on color
// alone. Both are named at their right end and in the legend.
const SERIES = [
  { key: 'p95', label: 'p95', color: 'var(--accent)', dash: undefined },
  { key: 'p50', label: 'Median', color: 'var(--muted)', dash: '4 4' },
] as const;

const PAD = { top: 22, right: 54, bottom: 26, left: 44 };
const secs = (ms: number | null) => (ms === null ? '—' : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`);

/** Median and p95 of new guides per day, with a line where a new backend release went live. */
export function LatencyChart({ data, releases = [] }: { data: LatencyPoint[]; releases?: { day: string; name: string }[] }) {
  const [box, W, H] = useSize(690, 300);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const last = Math.max(1, data.length - 1);
  const x = (i: number) => PAD.left + (i / last) * innerW;
  const { day, on } = useDay(data.length, (px) => Math.round(((px - PAD.left) / innerW) * last), W);
  const { max, ticks } = axis(Math.max(0, ...data.map((d) => d.p95 ?? 0)), 4000);
  const y = (v: number) => PAD.top + innerH - (v / max) * innerH;
  const labelEvery = Math.ceil(data.length / Math.max(3, Math.floor(innerW / 90)));

  // The line breaks on a day without new guides. Drawing through it would claim a value nobody measured.
  const path = (key: 'p50' | 'p95') => {
    let d = '';
    let pen = false;
    data.forEach((p, i) => {
      const v = p[key];
      if (v !== null) d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = v !== null;
    });
    return d;
  };
  // A day between two without new guides has no line to be on. It gets a dot, or it wouldn't be there at all.
  const alone = (key: 'p50' | 'p95') => data.flatMap((p, i) => (p[key] !== null && (data[i - 1]?.[key] ?? null) === null && (data[i + 1]?.[key] ?? null) === null ? [{ i, v: p[key] }] : []));
  const read = day === null ? null : data[day]!;
  // The names at the right end keep a line's height between them, however close the lines come.
  const ends = SERIES.flatMap((s) => {
    const i = data.findLastIndex((d) => d[s.key] !== null);
    return i < 0 ? [] : [{ ...s, x: x(i) + 8, y: y(data[i]![s.key]!) + 4 }];
  });
  if (ends.length === 2 && ends[1]!.y - ends[0]!.y < 14) {
    const middle = (ends[0]!.y + ends[1]!.y) / 2;
    ends[0]!.y = middle - 7;
    ends[1]!.y = middle + 7;
  }
  const marks = releases.flatMap((r) => {
    const i = data.findIndex((d) => d.day === r.day);
    return i > 0 ? [{ ...r, x: x(i) }] : [];
  });

  return (
    <ChartFrame
      legend={SERIES.map((s) => <span key={s.key}><i className="key" style={{ borderTop: `2px ${s.dash ? 'dashed' : 'solid'} ${s.color}` }} />{s.label}</span>)}
      table={{
        caption: 'Time to write a new guide, per day',
        head: ['Day', 'Median', 'p95', 'Requests', 'Failed'],
        rows: () => data.toReversed().map((d) => [dayLabel(d.day, true) + (releases.some((r) => r.day === d.day) ? `, ${releases.find((r) => r.day === d.day)!.name} went live` : ''), secs(d.p50), secs(d.p95), d.requests, d.errors]),
      }}
    >
      <div className="chart" ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Daily latency of new guides, median and p95. Arrow keys read one day at a time." {...on}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} />
              <text className="tick" x={PAD.left - 8} y={y(t) + 4} textAnchor="end">{t === 0 ? '0' : secs(t)}</text>
            </g>
          ))}
          {data.map((d, i) => (i % labelEvery === 0 ? <text key={d.day} className="tick" x={x(i)} y={H - 6} textAnchor="middle">{dayLabel(d.day)}</text> : null))}
          {marks.map((m) => (
            <g key={m.name}>
              <line className="mark-line" x1={m.x} x2={m.x} y1={PAD.top - 6} y2={PAD.top + innerH} />
              <text className="mark-label" x={m.x} y={PAD.top - 11} textAnchor={m.x > W - PAD.right - 60 ? 'end' : 'middle'}>{m.name}</text>
            </g>
          ))}
          {SERIES.map((s) => <path key={s.key} className={`line${s.dash ? '' : ' draw'}`} d={path(s.key)} stroke={s.color} strokeDasharray={s.dash} pathLength={s.dash ? undefined : 1} />)}
          {SERIES.map((s) => alone(s.key).map((p) => <circle key={`${s.key}-${p.i}`} className="dot" cx={x(p.i)} cy={y(p.v)} r={4} fill={s.color} />))}
          {ends.map((e) => <text key={e.key} className="tick" x={e.x} y={e.y}>{e.label}</text>)}
          {read ? (
            <g>
              <line className="crosshair" x1={x(day!)} x2={x(day!)} y1={PAD.top} y2={PAD.top + innerH} />
              {SERIES.map((s) => (read[s.key] === null ? null : <circle key={s.key} className="dot" cx={x(day!)} cy={y(read[s.key]!)} r={5} fill={s.color} />))}
            </g>
          ) : null}
        </svg>
        <div role="status">{read ? (
          <Tooltip left={x(day!) / W} before={day! > data.length / 2}>
            <div className="headline" style={{ marginBottom: 6 }}>{dayLabel(read.day, true)}</div>
            <div className="row"><span className="muted">p95</span><strong className="num">{secs(read.p95)}</strong></div>
            <div className="row"><span className="muted">Median</span><strong className="num">{secs(read.p50)}</strong></div>
            <div className="row total"><span className="muted">Requests</span><strong className="num">{read.requests}{read.errors ? ` · ${read.errors} failed` : ''}</strong></div>
          </Tooltip>
        ) : null}</div>
      </div>
    </ChartFrame>
  );
}
