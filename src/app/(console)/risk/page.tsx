import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { requirePagePermission, type Session } from '@/lib/session';
import { mostInWords, pointList, risks, riskSystem, riskTotals, signLabel, type AccountRisk, type Level, type RiskTotals } from '@/lib/risk';
import type { RiskRules } from '@/lib/settings';
import { num } from '@/lib/format';
import { RiskBadge, riskDay, RiskMeter, ruleNumbers } from '@/components/Risk';
import { PageHead } from '@/components/PageHead';
import { CountUp } from '@/components/CountUp';
import { PersonAvatar, PersonName } from '@/components/Person';
import { IconChevron, IconGauge } from '@/components/Icons';

export const metadata = { title: 'Risk' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;

/** What gave points, now or on the worst day. */
function why({ reasons, score, highest }: AccountRisk, mask: Session['mask']): string {
  const texts = (of: AccountRisk['reasons']) => of.filter((r) => r.points > 0).map((r) => mask(r.text, 'message')).join(' · ');
  return texts(reasons) || (highest.score > score && texts(highest.reasons)) || 'Nothing unusual';
}

function AccountRow({ account: a, session }: { account: AccountRisk; session: Session }) {
  return (
    // Not prefetched: opening a user is recorded in the audit log.
    <Link href={`/users/${encodeURIComponent(a.uid)}`} prefetch={false} className="mini-row token-row">
      <PersonAvatar user={a} session={session} />
      <span className="list-main">
        <strong><PersonName user={a} session={session} /></strong>
        <span className="footnote">{why(a, session.mask)}</span>
      </span>
      <RiskBadge level={a.level} />
      <span className="token-use">
        <RiskMeter {...a} />
        <span className="caption num"><strong className="strong">{Math.round(a.score)}</strong>{a.highest.score > a.score ? `, was ${Math.round(a.highest.score)} on ${riskDay(a.highest.on)}` : ' of 100'}</span>
      </span>
      <IconChevron className="chev" />
    </Link>
  );
}

/** Accounts on the page from the start. The rest is one click away, unless it's just a few. */
const FIRST = 8;

function Accounts({ accounts, session }: { accounts: AccountRisk[]; session: Session }) {
  const first = accounts.length > FIRST + 2 ? FIRST : accounts.length;
  return (
    <>
      {accounts.slice(0, first).map((a) => <AccountRow key={a.uid} account={a} session={session} />)}
      {accounts.length > first ? (
        <details className="show-more">
          <summary className="btn">Show all {num(accounts.length)}</summary>
          {accounts.slice(first).map((a) => <AccountRow key={a.uid} account={a} session={session} />)}
        </details>
      ) : null}
    </>
  );
}

function Points({ rules, session }: { rules: RiskRules; session: Session }) {
  const { plain, signed } = ruleNumbers(session);
  return (
    <section className="card section enter" style={i(6)}>
      <div className="card-head"><h2 className="title-3">What gives points</h2><span className="footnote">Kept in World Guide’s database</span></div>
      <dl className="prices two">
        {pointList(rules).map((p) => <div key={`${p.sign}-${p.from}`}><dt>{signLabel(p.sign, plain(p.from))}</dt><dd className="num">{signed(p.points)}</dd></div>)}
      </dl>
      <p className="caption" style={{ marginTop: 14 }}>
        {mostInWords(rules, plain)} Nobody would be blocked for less than {plain(rules.blockNeeds)} points from what they do, and nobody who pays.
      </p>
    </section>
  );
}

const Empty = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="card enter empty" style={i(1)}><IconGauge /><h2 className="title-3">{title}</h2><p>{children}</p></section>
);

/** How many accounts a level would be for. */
function LevelTile({ level, label, about, totals, rules, session, n }: { level: Level; label: string; about: string; totals: RiskTotals; rules: RiskRules; session: Session; n: number }) {
  return (
    <div className="card stat enter" style={i(n)}>
      <span className="stat-label">{label}</span>
      <span className="stat-value"><CountUp value={totals.now[level]} /></span>
      <span className="caption num">{about}, from {ruleNumbers(session).plain(rules.levels[level])} points on. In the last four weeks: {num(totals.worst[level])}.</span>
    </div>
  );
}

export default async function RiskPage() {
  const session = await requirePagePermission('appusers:read', '/risk');
  const [system, totals, accounts] = await session.cached('risk', () => Promise.all([riskSystem(), riskTotals(), risks()]));
  const rules = system?.rules;
  const head = <PageHead title="Risk" about="How much an account looks like a bot, or like someone who gets around the limits, from 0 to 100. For now it only watches: nobody is checked, blocked or banned because of it." />;

  if (!rules) {
    return (
      <>
        {head}
        {system
          ? <Empty title="No points yet">World Guide’s backend writes down the signs, and doesn’t know yet how many points each of them gives. An admin sets that once, see docs/SETUP.md.</Empty>
          : <Empty title="Not live yet">The backend that is live now has no risk score yet. It starts to look for signs with its next deploy, and they show here after the sync that follows.</Empty>}
      </>
    );
  }

  const tile = { totals, rules, session };
  return (
    <>
      {head}
      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">Accounts with a score</span>
          <span className="stat-value"><CountUp value={totals.accounts} /></span>
          <span className="caption">Everyone who asked for a guide or a plan in the last four weeks</span>
        </div>
        <LevelTile {...tile} level="check" label="Would get a check" about="To show that they are a person" n={2} />
        <LevelTile {...tile} level="block" label="Would be blocked for a day" about="No new guides or plans" n={3} />
        <LevelTile {...tile} level="review" label="Would stay blocked" about="Until an admin decides" n={4} />
      </section>

      <section className="card section enter" style={i(5)}>
        <div className="card-head"><h2 className="title-3">Accounts</h2><span className="footnote">The highest score first</span></div>
        {accounts.length ? <Accounts accounts={accounts} session={session} /> : <p className="footnote">Nobody has asked for a guide or a plan in the last four weeks.</p>}
      </section>

      <Points rules={rules} session={session} />
    </>
  );
}
