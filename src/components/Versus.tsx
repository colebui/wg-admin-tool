import type { ReactNode } from 'react';
import type { Comparison, Stat, Verdict } from '@/lib/speed';
import { MIN_SAMPLE, TARGET } from '@/lib/speed';
import { duration, num } from '@/lib/format';
import { IconCheck, IconClock } from './Icons';

const Claude = { first_token: 'say its first word', writing: 'write a guide' } as const;

function VerdictNote({ v }: { v: Verdict | null }): ReactNode {
  if (!v) return null;
  if (v.kind === 'early') return <span className="badge"><IconClock /> Early, {num(v.n)} of {MIN_SAMPLE} requests</span>;
  if (v.kind === 'reached') return <span className="badge good"><IconCheck /> {TARGET}x reached</span>;
  if (v.kind === 'short') return <span className="caption">{TARGET}x would be {duration(v.target)}</span>;
  return <span className="caption">{TARGET}x would be {duration(v.target)}, but Claude alone needs {duration(v.floor)} to {Claude[v.what]}</span>;
}

/** Cut, not rounded: 9.97 is "9.9x", because "10.0x" would claim the goal was reached. */
const amount = (f: number) => (f >= 10 ? String(Math.floor(f)) : (Math.floor(f * 10) / 10).toFixed(1));

/** Before and now, side by side. Each pair of bars has its own scale: the longer of the two fills it. */
export function Versus({ rows }: { rows: Comparison[] }) {
  return (
    <div className="versus">
      {rows.map((r) => {
        const max = Math.max(r.before?.p50 ?? 0, r.now?.p50 ?? 0, 1);
        const bar = (s: Stat | null, color: string, name: string) => (
          <>
            <span title={s ? `${name}: median of ${num(s.n)}, 95% within ${duration(s.p95)}` : undefined}>{s ? <i style={{ width: `${(s.p50 / max) * 100}%`, background: color }} /> : <span className="caption">nothing measured {name === 'Before' ? 'before' : 'yet'}</span>}</span>
            <span className="r">{s ? duration(s.p50) : ''}</span>
          </>
        );
        return (
          <div key={r.key} className="vs-row">
            <div><strong className="strong">{r.label}</strong>{r.detail ? <span className="caption" style={{ display: 'block' }}>{r.detail}</span> : null}</div>
            <div className="vs-bars">{bar(r.before, 'var(--faint)', 'Before')}{bar(r.now, 'var(--accent)', 'Now')}</div>
            <div className="vs-factor">{r.factor ? `${amount(r.factor)}x` : '—'}</div>
            {r.verdict ? <div className="vs-note"><VerdictNote v={r.verdict} /></div> : null}
          </div>
        );
      })}
    </div>
  );
}

/** One release only: how long each wait is, with nothing to hold it against yet. */
export function Waits({ rows }: { rows: Comparison[] }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>Wait</th><th className="r">Median</th><th className="r">p95</th><th className="r">Measured</th></tr></thead>
        <tbody>
          {rows.flatMap((r) => (r.now ? [(
            <tr key={r.key}>
              <td><strong className="strong">{r.label}</strong>{r.detail ? <span className="caption" style={{ display: 'block' }}>{r.detail}</span> : null}</td>
              <td className="r strong">{duration(r.now.p50)}</td><td className="r">{duration(r.now.p95)}</td><td className="r">{num(r.now.n)}</td>
            </tr>
          )] : []))}
        </tbody>
      </table>
    </div>
  );
}

export const VersusLegend = () => (
  <div className="legend" style={{ marginBottom: 4 }}>
    <span><i className="swatch" style={{ background: 'var(--faint)' }} />Before</span>
    <span><i className="swatch" style={{ background: 'var(--accent)' }} />Now</span>
    <span>median wait, shorter is better</span>
  </div>
);

/** The verdict in one or two sentences, or that it's too early for one. */
export function verdictLine(rows: Comparison[]): string {
  const judged = rows.filter((r) => r.verdict);
  const n = (k: Verdict['kind']) => judged.filter((r) => r.verdict!.kind === k).length;
  if (!judged.length) return `Nothing to compare yet. The faster backend says which release it is on every request, and this fills in once people have used it.`;
  if (n('early') === judged.length) return `Too early for a verdict: the new release needs ${MIN_SAMPLE} requests first.`;
  const some = (k: Verdict['kind'], one: string, many: string) => `${n(k)} ${n(k) === 1 ? one : many}`;
  const parts = [`${n('reached')} of ${judged.length} waits ${n('reached') === 1 ? 'is' : 'are'} at least ${TARGET}x shorter.`];
  if (n('limit')) parts.push(`${n('limit')} can’t be, because Claude itself takes longer than the goal.`);
  if (n('short')) parts.push(`${some('short', 'isn’t', 'aren’t')} there yet.`);
  if (n('early')) parts.push(`${some('early', 'needs', 'need')} more requests before it counts.`);
  const fewest = Math.min(...judged.map((r) => r.before!.n));
  if (fewest < MIN_SAMPLE) parts.push(`“Before” is as few as ${num(fewest)} requests, so take it as a rough picture.`);
  return parts.join(' ');
}
