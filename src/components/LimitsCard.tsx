import { lastLimitNote, limitState, spendingLimits, type Purse } from '@/lib/limits';
import type { Session } from '@/lib/session';
import { usd } from '@/lib/format';
import { IconWarning } from './Icons';

/** "$400" for a round limit, "$2.50" for any other. */
const plain = (n: number) => usd(n).replace(/\.00$/, '');
const PURSE: Record<string, string> = { ai: 'AI', google: 'Google Maps' };

function PurseMeter({ name, purse }: { name: string; purse: Purse }) {
  const [day, month] = [limitState(purse.day), limitState(purse.month)];
  const worst = [day, month].includes('reached') ? 'reached' : [day, month].includes('near') ? 'near' : 'fine';
  const share = purse.month.limit ? purse.month.spent / purse.month.limit : 1;
  return (
    <div>
      <div className="hbar-top">
        <strong className="strong">{name}</strong>
        <span className="num"><strong className="strong">{usd(purse.month.spent)}</strong> <span className="muted">of {plain(purse.month.limit)}</span></span>
      </div>
      <div className={`meter ${worst === 'reached' ? 'bad' : worst === 'near' ? 'warn' : ''}`} role="img" aria-label={`${Math.round(share * 100)}% of this month’s ${name} limit used`}>
        <span style={{ width: `${Math.min(100, share * 100)}%` }} />
      </div>
      <p className="caption num" style={{ marginTop: 5 }}>{usd(purse.day.spent)} of {plain(purse.day.limit)} today</p>
      {worst === 'fine' ? null : (
        <p className={`badge ${worst === 'reached' ? 'bad' : 'warn'}`} style={{ marginTop: 6 }}>
          <IconWarning /> {worst === 'near' ? `Close to ${day === 'near' ? 'today’s' : 'this month’s'} limit` : month === 'reached' ? 'Reached for this month' : 'Reached for today'}
        </p>
      )}
    </div>
  );
}

const NOTHING = {
  missing: 'The backend that is live now has no limits yet. They come with its next deploy.',
  unreachable: 'The backend didn’t answer just now, so where its limits stand isn’t known.',
  none: 'Connect the World Guide backend to see its limits.',
};

/** What the backend may spend this month and today, read from it as the page opens. */
export async function LimitsBody({ session }: { session: Session }) {
  const [limits, note] = await Promise.all([spendingLimits(), session.cached('limit-note', lastLimitNote)]);
  if (limits.kind !== 'known') return <p className="footnote">{NOTHING[limits.kind]}</p>;
  return (
    <>
      <div className="hbars">
        <PurseMeter name="AI" purse={limits.ai} />
        <PurseMeter name="Google Maps" purse={limits.google} />
      </div>
      <p className="caption" style={{ marginTop: 14 }}>
        Past a limit, new guides and searches wait until the next day or month. Guides that are already written still open.
        Google’s free calls each month don’t count, so it can be less here than in the charts.
        {note ? ` Last ${note.percent >= 100 ? 'reached' : 'warning'}: ${PURSE[note.purse] ?? note.purse}, ${note.percent}% of a ${note.period}’s limit on ${note.at.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}.` : ''}
      </p>
    </>
  );
}
