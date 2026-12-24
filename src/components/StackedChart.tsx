'use client';
import { num, usd } from '@/lib/format';
import { ChartFrame, Tooltip } from './ChartFrame';
import { axis, dayLabel, useDay, useSize } from './chart';

export interface Series {
  key: string;
  label: string;
  color: string;
}
export type StackedDay = { day: string } & Record<string, number | string>;

const PAD = { top: 10, right: 8, bottom: 26, left: 44 };
const GAP = 2; // of the surface, between the parts of a bar

/** Digits after the point that a step needs: 2 for $0.05, 3 for $0.025. */
const decimals = (step: number) => [2, 3, 4, 5].find((d) => Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) ?? 6;
const compact = (n: number) => (n >= 10_000 ? `${n / 1000}K` : num(n));
const UNIT = {
  usd: { value: (n: number) => usd(n), tick: (n: number, step: number) => (n >= 10_000 ? `$${n / 1000}K` : `$${step < 1 && n ? n.toFixed(decimals(step)) : num(n)}`), fallback: 1 },
  count: { value: (n: number) => num(n), tick: compact, fallback: 4 },
};

/** Flat at the bottom; the end that carries the value is rounded. */
function bar(x: number, y: number, w: number, h: number, rounded: boolean) {
  const r = rounded ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}${r ? `Q${x},${y} ${x + r},${y}` : ''}H${x + w - r}${r ? `Q${x + w},${y} ${x + w},${y + r}` : ''}V${y + h}Z`;
}

/** One bar per day, stacked by series, in the order given. Colors follow the series, never its size. */
export function StackedChart({ data, series, unit, title }: { data: StackedDay[]; series: readonly Series[]; unit: keyof typeof UNIT; title: string }) {
  const [box, W, H] = useSize(690, 320);
  const f = UNIT[unit];
  const at = (d: StackedDay, key: string) => Number(d[key] ?? 0);
  const total = (d: StackedDay) => series.reduce((a, s) => a + at(d, s.key), 0);

  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const band = innerW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(24, band * 0.7));
  const { day, on } = useDay(data.length, (x) => Math.floor((x - PAD.left) / band), W);

  const { max, step, ticks } = axis(Math.max(0, ...data.map(total)), f.fallback, unit === 'count');
  const y = (v: number) => (v / max) * innerH;
  const labelEvery = Math.ceil(data.length / Math.max(3, Math.floor(innerW / 90)));

  // One path per series instead of one node per bar: 90 days of five series are 5 nodes, not 450.
  const drawn = (days: number[]) => {
    const d = new Map(series.map((s) => [s.key, '']));
    for (const i of days) {
      const parts = series.filter((s) => at(data[i]!, s.key) > 0);
      const x = Math.round((PAD.left + i * band + (band - barW) / 2) * 10) / 10;
      let base = PAD.top + innerH;
      parts.forEach((s, j) => {
        const h = y(at(data[i]!, s.key));
        const height = j && h > 2 * GAP ? h - GAP : h; // a part too thin for the gap goes without, rather than missing
        base -= h;
        d.set(s.key, d.get(s.key) + bar(x, Math.round(base * 10) / 10, Math.round(barW * 10) / 10, Math.round(height * 10) / 10, j === parts.length - 1));
      });
    }
    return series.map((s) => (d.get(s.key) ? <path key={s.key} d={d.get(s.key)} fill={s.color} /> : null));
  };
  const read = day === null ? null : data[day]!;

  return (
    <ChartFrame
      legend={series.length > 1 ? series.map((s) => <span key={s.key}><i className="swatch" style={{ background: s.color }} />{s.label}</span>) : null}
      table={{
        caption: title,
        head: ['Day', ...series.map((s) => s.label), ...(series.length > 1 ? ['Total'] : [])],
        rows: () => data.toReversed().map((d) => [dayLabel(d.day, true), ...series.map((s) => f.value(at(d, s.key))), ...(series.length > 1 ? [f.value(total(d))] : [])]),
      }}
    >
      <div className="chart" ref={box}>
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}, ${data.length} days. Arrow keys read one day at a time.`} {...on}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.left} x2={W - PAD.right} y1={PAD.top + innerH - y(t)} y2={PAD.top + innerH - y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} />
              <text className="tick" x={PAD.left - 8} y={PAD.top + innerH - y(t) + 4} textAnchor="end">{f.tick(t, step)}</text>
            </g>
          ))}
          <g className="bar" opacity={day === null ? undefined : 0.4}>{drawn(data.map((_, i) => i))}</g>
          {day === null ? null : drawn([day])}
          {data.map((d, i) => (i % labelEvery === 0 ? <text key={d.day} className="tick" x={PAD.left + i * band + band / 2} y={H - 6} textAnchor="middle">{dayLabel(d.day)}</text> : null))}
          <rect className="col-hit" x={PAD.left} y={PAD.top} width={innerW} height={innerH} />
        </svg>
        <div role="status">{read ? (
          <Tooltip left={(PAD.left + (day! + 0.5) * band) / W} before={day! > data.length / 2}>
            <div className="headline" style={{ marginBottom: 6 }}>{dayLabel(read.day, true)}</div>
            {series.toReversed().map((s) => (
              <div className="row" key={s.key}>
                <span className="row muted" style={{ gap: 6 }}><i className="key" style={{ background: s.color }} />{s.label}</span>
                <strong className="num">{f.value(at(read, s.key))}</strong>
              </div>
            ))}
            {series.length > 1 ? <div className="row total"><span>Total</span><strong className="num">{f.value(total(read))}</strong></div> : null}
          </Tooltip>
        ) : null}</div>
      </div>
    </ChartFrame>
  );
}
