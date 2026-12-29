import { num, usd } from '@/lib/format';
import { PLAN_LABEL, type Plan } from '@/lib/settings';
import { tokensLeft, type ActionUse, type PersonTokens, type TokenUse } from '@/lib/token-use';
import { IconWarning } from './Icons';

/** Tokens are whole numbers to read. A real cost past the usual price adds parts of one. */
export const tokenCount = (n: number) => num(Math.round(n));
/** The plan someone pays for. Nothing for those who don't. */
export const PlanBadge = ({ plan, className = '' }: { plan: Plan | null; className?: string }) =>
  plan && plan !== 'free' ? <span className={`badge sub ${className}`}>{PLAN_LABEL[plan]}</span> : null;

const TONE = { fine: '', near: 'warn', reached: 'bad' } as const;

/** How much of this month's tokens someone used. The color goes by all they have left, so with extra ones it stays calm. */
export function TokenMeter({ used, limit, state }: TokenUse) {
  const share = limit ? used / limit : 1;
  return (
    <div className={`meter ${TONE[state]}`} role="img" aria-label={`${Math.round(share * 100)}% of this month’s tokens used`}>
      <span style={{ width: `${Math.min(100, share * 100)}%` }} />
    </div>
  );
}

/** Only for those who have none left, or few. */
export const TokenBadge = ({ state }: TokenUse) =>
  state === 'fine' ? null : <span className={`badge ${TONE[state]}`}><IconWarning /> {state === 'reached' ? 'Out of tokens' : 'Few tokens left'}</span>;

/** All that someone has left. Once this month's are gone, the meter is full, and what's left are extra ones. */
const left = (t: TokenUse) => `${tokenCount(tokensLeft(t))}${t.used >= t.limit && t.extra ? ' extra' : ''} left`;

/** What someone used in a month, and in the current one what they have left. */
export const PersonUse = ({ person: { used, tokens }, isNow }: { person: PersonTokens; isNow: boolean }) => (
  <span className="token-use">
    {isNow && tokens ? <TokenMeter {...tokens} /> : null}
    <span className="caption num"><strong className="strong">{tokenCount(used)}</strong> used{isNow && tokens ? ` · ${left(tokens)}` : ''}</span>
  </span>
);

type Answers = Pick<ActionUse, 'new' | 'saved' | 'tokens' | 'cost' | 'savedCost'>;

/** A count, and on a phone what it cost below it, since the columns for that don't fit there. */
const Count = ({ n, cost }: { n: number; cost: number }) => <td className="r">{n ? <>{num(n)}<span className="caption only-phone">{usd(cost)}</span></> : '—'}</td>;

const AnswerCells = ({ row: r }: { row: Answers }) => (
  <>
    <Count n={r.new} cost={r.cost} />
    <Count n={r.saved} cost={r.savedCost} />
    <td className="r">{tokenCount(r.tokens)}</td>
    <td className="r hide-phone">{usd(r.cost)}</td>
    <td className="r hide-phone">{r.saved ? usd(r.savedCost) : '—'}</td>
  </>
);

/** What someone, or everyone, got for their tokens: how much of it was new, and how much was there already. */
export function AnswersTable({ rows, used }: { rows: ActionUse[]; used: number }) {
  const sum = (key: keyof Answers) => rows.reduce((a, r) => a + r[key], 0);
  const together = { new: sum('new'), saved: sum('saved'), tokens: sum('tokens'), cost: sum('cost'), savedCost: sum('savedCost') };
  const beyond = Math.round(used - together.tokens);
  return (
    <>
      <p className="caption only-phone">Below each number is what it cost us, or would have cost for the saved ones.</p>
      <div className="table-wrap">
        <table className="table answers">
          <thead><tr><th>What</th><th className="r">New</th><th className="r">Saved</th><th className="r">Tokens</th><th className="r hide-phone">Cost us</th><th className="r hide-phone">Saved ones would have cost</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.action}><td>{r.label}</td><AnswerCells row={r} /></tr>)}</tbody>
          <tfoot><tr><td>Together</td><AnswerCells row={together} /></tr></tfoot>
        </table>
      </div>
      {beyond > 0 ? <p className="caption" style={{ marginTop: 28 }}>{num(beyond)} more {beyond === 1 ? 'token is' : 'tokens are'} counted where the calls really cost more than usual.</p> : null}
    </>
  );
}
