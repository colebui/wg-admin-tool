import type { CSSProperties } from 'react';
import { startsOver, tokenState, type MyTokens, type TokenSystem } from '@/lib/token-use';
import { pct } from '@/lib/format';
import { Locked, TokenLimitButton } from './ActionForms';
import { TokenBadge, tokenCount, TokenMeter, dollars } from './Tokens';

const shortDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Where one person stands this month, and the way to give them another limit. `together`: they have more than one account. */
export function TokenCard({ uid, tokens, system, month, together, canWrite }: { uid: string; tokens: MyTokens | null; system: TokenSystem | null; month: string; together: boolean; canWrite: boolean }) {
  if (!tokens) {
    return (
      <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
        <h2 className="title-3" style={{ marginBottom: 12 }}>Tokens this month</h2>
        <p className="footnote">The backend that is live now doesn’t count tokens yet. That starts with its next deploy.</p>
      </div>
    );
  }
  const usdPerToken = system?.usdPerToken ?? 0.01;
  const limitUsd = Math.round(tokens.limit * usdPerToken * 100) / 100;
  const until = shortDate(startsOver(month));
  const own = system !== null && limitUsd !== system.usd;
  return (
    <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
      <div className="card-head">
        <h2 className="title-3">Tokens this month</h2>
        {canWrite && system ? <TokenLimitButton uid={uid} limitUsd={limitUsd} usual={{ usd: system.usd, tokens: system.tokens }} /> : null}
      </div>
      <p style={{ marginBottom: 10 }}>
        <span className="stat-value">{tokenCount(tokens.used)}</span> <span className="footnote num">of {tokenCount(tokens.limit)}</span>
      </p>
      <TokenMeter {...tokens} />
      <p className="footnote num" style={{ marginTop: 10 }}>
        {tokens.limit ? `${pct(tokens.used / tokens.limit, 0)} of ${dollars(limitUsd)} a month` : 'No tokens at all'}{own ? `, where others get ${dollars(system.usd)}` : ''}. Starts over on {until}.{together ? ' All of their accounts count together.' : ''}
      </p>
      {tokenState(tokens) === 'fine' ? null : (
        <p style={{ marginTop: 10 }}><TokenBadge {...tokens} />{tokens.reachedAt ? <span className="caption"> on {shortDate(tokens.reachedAt)}</span> : null}</p>
      )}
      {tokens.reachedAt && tokens.used < tokens.limit ? <p className="caption" style={{ marginTop: 8 }}>Something new would have taken more than was left.</p> : null}
      {canWrite ? null : <div style={{ marginTop: 10 }}><Locked text="Editors can change the monthly limit." /></div>}
    </div>
  );
}
