import type { CSSProperties } from 'react';
import { MASK } from '@/lib/mask';
import { isLevel, type Level, type Reason, type Risk } from '@/lib/risk';
import type { Session } from '@/lib/session';
import { IconWarning } from './Icons';

const BADGE: Record<Level, { word: string; tone: 'warn' | 'bad' }> = {
  check: { word: 'Check', tone: 'warn' },
  block: { word: 'Block', tone: 'bad' },
  review: { word: 'Needs a decision', tone: 'bad' },
};

/** What a score would lead to. Nothing for one that wouldn't lead to anything. */
export function RiskBadge({ level }: { level: string }) {
  if (!isLevel(level)) return null;
  const { word, tone } = BADGE[level];
  return <span className={`badge ${tone}`}><IconWarning /> {word}</span>;
}

/** The score by how full it is, and by its color what it would lead to. */
export function RiskMeter({ score, level }: Pick<Risk, 'score' | 'level'>) {
  return (
    <div className={`meter ${isLevel(level) ? BADGE[level].tone : ''}`} role="img" aria-label={`Risk score ${Math.round(score)} of 100`}>
      <span style={{ width: `${score}%` }} />
    </div>
  );
}

/**
 * How many points something gives. Whoever knows the numbers knows how to stay below them, so privacy mode hides them
 * from a recording. Those of the demo are made up, and stay.
 */
export function ruleNumbers(session: Session) {
  const hidden = session.privacy && !session.demoData;
  return {
    plain: (n: number) => (hidden ? MASK : n.toLocaleString('en-US')),
    signed: (n: number) => (hidden ? MASK : n < 0 ? `−${-n}` : `+${n}`),
  };
}

/** "Dec 20", from the day a score or a sign belongs to. */
export const riskDay = (on: string) => new Date(`${on}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

function Reasons({ reasons, session }: { reasons: Reason[]; session: Session }) {
  const { signed } = ruleNumbers(session);
  return (
    <dl className="prices">
      {reasons.map((r) => (
        <div key={r.sign}>
          <dt>{session.mask(r.text, 'message')}{r.on ? <span className="caption">{riskDay(r.on)}</span> : null}</dt>
          <dd className="num">{signed(r.points)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** One account's score and where it comes from. */
export function RiskCard({ risk, session }: { risk: Risk; session: Session }) {
  const { score, reasons, highest } = risk;
  return (
    <div className="card enter" style={{ '--i': 6 } as CSSProperties}>
      <div className="card-head"><h2 className="title-3">Risk score</h2><RiskBadge level={risk.level} /></div>
      <p style={{ marginBottom: 10 }}><span className="stat-value">{Math.round(score)}</span> <span className="footnote num">of 100</span></p>
      <RiskMeter {...risk} />
      <div style={{ marginTop: 6 }}>{reasons.length ? <Reasons reasons={reasons} session={session} /> : <p className="footnote">Nothing unusual in the last week.</p>}</div>
      {highest.score > score ? (
        <>
          <p className="footnote num" style={{ marginTop: 14 }}><strong className="strong">{Math.round(highest.score)} on {riskDay(highest.on)}</strong>, the highest of the last four weeks</p>
          <Reasons reasons={highest.reasons} session={session} />
        </>
      ) : null}
      <p className="caption" style={{ marginTop: 10 }}>It only watches for now. Nothing happens to them because of it.</p>
    </div>
  );
}
