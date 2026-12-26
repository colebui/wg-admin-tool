import { billedBy, operationLabel, providerColor, providerLabel } from '@/lib/providers';
import type { ModelBreakdown } from '@/lib/spend';
import { num, numCompact, usd } from '@/lib/format';

/** Spend per model as bars, largest first. Past `limit` the rest is one line, never just left out. */
export function ModelBars({ models, empty, limit = Infinity }: { models: ModelBreakdown[]; empty: string; limit?: number }) {
  const max = Math.max(...models.map((m) => m.cost), 0.0001);
  if (!models.length) return <p className="footnote">{empty}</p>;
  const rest = models.length > limit + 1 ? models.slice(limit) : [];
  return (
    <div className="hbars">
      {models.slice(0, models.length - rest.length).map((m) => (
        <div key={`${m.provider}-${m.model}-${m.operation}`}>
          <div className="hbar-top">
            <span className="row" style={{ gap: 8, minWidth: 0 }}>
              <i className="swatch" style={{ background: providerColor(m.provider) }} />
              <strong className="strong" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{m.model}</strong>
            </span>
            <span className="num strong">{usd(m.cost)}</span>
          </div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(m.cost / max) * 100}%`, background: providerColor(m.provider) }} /></div>
          <div className="caption num" style={{ marginTop: 4 }}>{operationLabel(m.operation)} · {num(m.calls)} {m.calls === 1 ? 'call' : 'calls'} · {billedBy(m, numCompact)}</div>
        </div>
      ))}
      {rest.length ? <p className="caption num">and {rest.length} smaller ones: {usd(rest.reduce((a, m) => a + m.cost, 0))} in {num(rest.reduce((a, m) => a + m.calls, 0))} calls</p> : null}
    </div>
  );
}
