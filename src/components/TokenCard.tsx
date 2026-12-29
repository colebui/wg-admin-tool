import type { CSSProperties } from 'react';
import type { TokenSystem } from '@/lib/settings';
import type { AppUserRow } from '@/lib/spend';
import { tokensLeft } from '@/lib/token-use';
import { Locked, TokenLimitButton } from './ActionForms';
import { TokenBadge, tokenCount, TokenMeter } from './Tokens';

const shortDate = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** What one person has left, and the way to give them another number a month. `together`: they have more than one account. */
export function TokenCard({ user, system, together, canWrite }: { user: AppUserRow; system: TokenSystem | null; together: boolean; canWrite: boolean }) {
  const { tokens, plan } = user;
  const offer = system?.plans[plan];
  if (!tokens) {
    return (
      <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
        <h2 className="title-3" style={{ marginBottom: 12 }}>Tokens left</h2>
        <p className="footnote">The backend that is live now doesn’t count tokens yet. That starts with its next deploy.</p>
      </div>
    );
  }
  const { used, limit, extra, resetsAt } = tokens;
  return (
    <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
      <div className="card-head">
        <h2 className="title-3">Tokens left</h2>
        {canWrite && system && offer ? <TokenLimitButton uid={user.uid} tokens={limit} plan={plan === 'free' ? null : offer.name} usual={offer.tokens} usdPerToken={system.usdPerToken} /> : null}
      </div>
      <p className="row wrap" style={{ marginBottom: 10 }}><span className="stat-value">{tokenCount(tokensLeft(tokens))}</span> <TokenBadge {...tokens} /></p>
      <TokenMeter {...tokens} />
      <dl className="prices" style={{ marginTop: 6 }}>
        <div>
          <dt>This month<span className="caption num">{tokenCount(used)} of {tokenCount(limit)} used.{resetsAt ? ` New ones come on ${shortDate(resetsAt)}.` : ''}</span></dt>
          <dd className="num">{tokenCount(Math.max(0, limit - used))}</dd>
        </div>
        <div>
          <dt>Extra<span className="caption">Those to start with, and bought ones. They never run out.</span></dt>
          <dd className="num">{tokenCount(extra)}</dd>
        </div>
      </dl>
      {offer && limit !== offer.tokens ? <p className="caption num" style={{ marginTop: 8 }}>{plan === 'free' ? 'Without a plan' : `With ${offer.name}`}, others get {tokenCount(offer.tokens)} a month.</p> : null}
      {together ? <p className="caption" style={{ marginTop: 8 }}>All of their accounts share these.</p> : null}
      {canWrite ? null : <div style={{ marginTop: 10 }}><Locked text="Editors can change how many they get." /></div>}
    </div>
  );
}
