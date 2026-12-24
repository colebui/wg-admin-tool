import { billedBy, operationLabel, providerColor, providerLabel } from '@/lib/providers';
import type { ModelBreakdown } from '@/lib/spend';
import { num, numCompact, usd } from '@/lib/format';

/** Spend per model as bars, largest first. */
export function ModelBars({ models, empty }: { models: ModelBreakdown[]; empty: string }) {
  const max = Math.max(...models.map((m) => m.cost), 0.0001);
  if (!models.length) return <p className="footnote">{empty}</p>;
  return (
    <div className="hbars">
      {models.map((m) => (
        <div key={`${m.provider}-${m.model}-${m.operation}`}>
          <div className="hbar-top">
            <span className="row" style={{ gap: 8, minWidth: 0 }}>
              <i className="swatch" style={{ background: providerColor(m.provider) }} />
              <span style={{ minWidth: 0 }}><strong className="strong">{m.model}</strong> <span className="footnote">{operationLabel(m.operation)}</span></span>
            </span>
            <span className="num strong">{usd(m.cost)}</span>
          </div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(m.cost / max) * 100}%`, background: providerColor(m.provider) }} /></div>
          <div className="caption num" style={{ marginTop: 4 }}>{num(m.calls)} calls · {billedBy(m, numCompact)} · {providerLabel(m.provider)}</div>
        </div>
      ))}
    </div>
  );
}
