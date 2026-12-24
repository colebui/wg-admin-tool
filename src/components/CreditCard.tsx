import type { CSSProperties } from 'react';
import { onPaceFor, type CreditUse } from '@/lib/credits';
import { num, numCompact } from '@/lib/format';
import { CreditLimitButton } from './ActionForms';
import { IconWarning } from './Icons';

const shortDate = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

const howCounted = ({ counted, narrations }: CreditUse) =>
  counted && counted === narrations ? 'What ElevenLabs says it charged World Guide.'
  : counted ? `ElevenLabs’ own count for ${num(counted)} of them, the rest at the same rate per character.`
  : 'Estimated at one credit per character of World Guide’s own calls.';

/** ElevenLabs credits used in the current month of the plan, against what the plan allows. */
export function CreditCard({ use, resetDay, canEdit }: { use: CreditUse; resetDay: number; canEdit: boolean }) {
  const share = use.limit ? use.credits / use.limit : null;
  const pace = onPaceFor(use);
  const over = share !== null && share >= 1;
  const short = !over && use.limit !== null && pace !== null && pace > use.limit;
  return (
    <div className="card enter" style={{ '--i': 6 } as CSSProperties}>
      <div className="card-head">
        <h2 className="title-3">ElevenLabs credits</h2>
        {canEdit ? <CreditLimitButton monthly={use.limit} resetDay={resetDay} /> : null}
      </div>
      <p style={{ marginBottom: 10 }}>
        <span className="stat-value">{numCompact(use.credits)}</span>{' '}
        <span className="footnote">{use.limit ? `of ${numCompact(use.limit)}` : 'used, no limit set'}</span>
      </p>
      {share !== null ? (
        <div className={`meter ${over ? 'bad' : share >= 0.8 || short ? 'warn' : ''}`} role="img" aria-label={`${Math.round(share * 100)}% of this month’s credits used`} style={{ marginBottom: 10 }}>
          <span style={{ width: `${Math.min(100, share * 100)}%` }} />
        </div>
      ) : null}
      <p className="footnote">
        {num(use.narrations)} narrations since {shortDate(use.since)}
        {pace !== null ? `. At this pace ${numCompact(pace)} by ${shortDate(use.until)}, when it starts over.` : `. Starts over on ${shortDate(use.until)}.`}
      </p>
      {over ? <p className="badge bad" style={{ marginTop: 10 }}><IconWarning /> Used up until {shortDate(use.until)}</p> : null}
      {short ? <p className="badge warn" style={{ marginTop: 10 }}><IconWarning /> Runs out before {shortDate(use.until)}</p> : null}
      <p className="caption" style={{ marginTop: 10 }}>{howCounted(use)} Other use of the same account isn’t in here.</p>
    </div>
  );
}
