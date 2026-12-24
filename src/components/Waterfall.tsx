import type { CSSProperties, ReactNode } from 'react';
import { duration } from '@/lib/format';
import { IconChevron, IconWarning } from './Icons';

export interface WaterfallRow {
  id: string;
  label: string;
  caption?: string;
  depth: number;
  start: number; // ms from the trace start
  duration: number; // ms
  error?: boolean;
  /** Shown when the row is expanded. Rows without detail don't expand. */
  detail?: ReactNode;
}

/** Round tick step (1, 2, 5 x 10^n ms) giving about five ticks. */
function tickStep(total: number) {
  const raw = Math.max(total, 1) / 5;
  const exp = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / exp;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * exp;
}

/**
 * A trace as a waterfall: one row per span, a bar positioned by start offset and duration on a
 * shared time axis. Rows are <details>, so a span's attributes open in place without JavaScript.
 */
export function Waterfall({ rows, total, label = 'Trace timeline' }: { rows: WaterfallRow[]; total: number; label?: string }) {
  const span = Math.max(total, ...rows.map((r) => r.start + r.duration), 1);
  const step = tickStep(span);
  const ticks = Array.from({ length: Math.floor(span / step) + 1 }, (_, i) => i * step).filter((t) => t <= span);
  const x = (ms: number) => `${Math.min(100, (ms / span) * 100)}%`;

  return (
    <div className="wf" role="group" aria-label={label}>
      <div className="wf-head" aria-hidden>
        <span className="caption">Span</span>
        <div className="wf-ticks">
          {ticks.map((t) => <span key={t} style={{ left: x(t) }}>{t === 0 ? '0' : duration(t)}</span>)}
        </div>
      </div>
      {rows.map((r, i) => {
        // The time stands after the bar, or before it when the bar ends too close to the edge. A bar that
        // takes up nearly the whole width carries it inside.
        const [from, to] = [r.start / span, (r.start + r.duration) / span];
        const place = to < 0.84 ? 'after' : from > 0.16 ? 'before' : 'inside';
        const bar = (
          <>
            <span className="wf-label">
              {r.detail ? <IconChevron className="disclosure" width={11} height={11} /> : <span style={{ width: 11, flex: 'none' }} />}
              {r.error ? <IconWarning width={13} height={13} style={{ color: 'var(--bad)', flex: 'none' }} aria-label="Failed" /> : null}
              <span className="name" title={r.label}>{r.label}</span>
              {r.caption ? <span className="caption">{r.caption}</span> : null}
            </span>
            <span className="wf-track">
              <span
                className={`wf-bar${r.error ? ' err' : r.depth > 1 ? ' child' : ''}`}
                style={{ left: x(r.start), width: `max(2px, ${(r.duration / span) * 100}%)`, '--i': i } as CSSProperties}
              />
              <span
                className={`wf-time ${place}`}
                style={place === 'after' ? { left: `calc(${x(r.start + r.duration)} + 6px)` } : { right: `calc(${100 - (place === 'before' ? from : Math.min(1, to)) * 100}% + 6px)` }}
              >
                {duration(r.duration)}
              </span>
            </span>
          </>
        );
        return r.detail ? (
          <details key={r.id} className="wf-row" style={{ '--d': r.depth } as CSSProperties}>
            <summary>{bar}</summary>
            <div className="wf-detail">{r.detail}</div>
          </details>
        ) : (
          <div key={r.id} className="wf-row" style={{ '--d': r.depth } as CSSProperties}>
            <div className="wf-sum">{bar}</div>
          </div>
        );
      })}
      {/* Hidden by a wrapper: a table ignores a width of 1px, and would make the page wider than a phone. */}
      <div className="sr-only">
        <table>
          <caption>{label}</caption>
          <thead><tr><th>Span</th><th>Starts at</th><th>Duration</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((r) => <tr key={r.id}><td>{r.label}</td><td>{duration(r.start)}</td><td>{duration(r.duration)}</td><td>{r.error ? 'Failed' : 'OK'}</td></tr>)}
          </tbody>
        </table>
      </div>
    </div>
  );
}
