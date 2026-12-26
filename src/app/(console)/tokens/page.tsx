import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission, type Session } from '@/lib/session';
import { monthName, startsOver, thisMonth, tokenMonths, tokenPeople, tokensByAction, tokensByDay, tokenSystem, tokenTotals, type PersonTokens, type TokenPrice, type TokenSystem } from '@/lib/token-use';
import { NEARLY } from '@/lib/limits';
import { num, usd } from '@/lib/format';
import { AnswersTable, dollars, tokenCount, TokenMeter } from '@/components/Tokens';
import { StackedChart } from '@/components/StackedChart';
import { PageHead } from '@/components/PageHead';
import { Segmented } from '@/components/Segmented';
import { CountUp } from '@/components/CountUp';
import { PersonAvatar, PersonName } from '@/components/Person';
import { IconChevron, IconCoin } from '@/components/Icons';

export const metadata = { title: 'Tokens' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;

function PersonRow({ person: p, session }: { person: PersonTokens; session: Session }) {
  return (
    // Not prefetched: opening a user is recorded in the audit log.
    <Link href={`/users/${encodeURIComponent(p.uid)}`} prefetch={false} className="mini-row token-row">
      <PersonAvatar user={p} session={session} />
      <span className="list-main">
        <strong><PersonName user={p} session={session} /></strong>
        <span className="footnote num">{num(p.new)} new · {num(p.saved)} saved{p.accounts > 1 ? ` · ${num(p.accounts)} accounts` : ''}</span>
      </span>
      <span className="token-use">
        <TokenMeter {...p} />
        <span className="caption num"><strong className="strong">{tokenCount(p.used)}</strong> of {tokenCount(p.limit)}</span>
      </span>
      <span className="list-value amount num">{usd(p.cost)}</span>
      <IconChevron className="chev" />
    </Link>
  );
}

/** People on the page from the start. The rest is one click away, unless it's just a few. */
const FIRST = 8;

function People({ people, session }: { people: PersonTokens[]; session: Session }) {
  const first = people.length > FIRST + 2 ? FIRST : people.length;
  return (
    <>
      {people.slice(0, first).map((p) => <PersonRow key={p.uid} person={p} session={session} />)}
      {people.length > first ? (
        <details className="show-more">
          <summary className="btn">Show all {num(people.length)}</summary>
          {people.slice(first).map((p) => <PersonRow key={p.uid} person={p} session={session} />)}
        </details>
      ) : null}
    </>
  );
}

function Prices({ system, prices }: { system: TokenSystem; prices: TokenPrice[] }) {
  return (
    <div className="card enter" style={i(6)}>
      <div className="card-head"><h2 className="title-3">What each thing takes</h2><span className="footnote num">1 token = {system.usdPerToken === 0.01 ? '1 cent' : usd(system.usdPerToken, true)}</span></div>
      <dl className="prices">
        {prices.map((p) => (
          <div key={p.action}>
            <dt>{p.label}{p.basis ? <span className="caption">{p.basis}</span> : null}</dt>
            <dd className="num">{tokenCount(p.tokens)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default async function TokensPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const session = await requirePagePermission('appusers:read', '/tokens');
  const { cached } = session;
  const [known, months, asked] = await Promise.all([cached('token-system', tokenSystem), cached('token-months', () => tokenMonths()), searchParams.then((p) => p.month)]);
  const month = asked && months.includes(asked) ? asked : months[0]!;
  const [totals, actions, days, people] = await cached(`tokens:${month}`, () => Promise.all([tokenTotals(month), tokensByAction(month), tokensByDay(month), tokenPeople(month)]));
  const system = known?.system;

  const head = (
    <PageHead
      title="Tokens"
      about={system
        ? `Whatever costs us money in the app takes tokens, one for each cent it costs on average. Everyone gets ${num(system.tokens)} a month, worth ${dollars(system.usd)}. Someone who has used them up can still open every guide that is already written.`
        : 'What everyone may use up a month, and what they did use.'}
    >
      {months.length > 1 ? <Segmented label="Month" value={month} options={months.toReversed().map((m) => ({ value: m, label: monthName(m, 'short'), href: `/tokens?month=${m}` }))} /> : null}
    </PageHead>
  );

  if (!known && !totals.people) {
    return (
      <>
        {head}
        <section className="card enter empty" style={i(1)}>
          <IconCoin />
          <h2 className="title-3">Not live yet</h2>
          <p>The backend that is live now doesn’t count tokens yet. That starts with its next deploy, and shows here after the sync that follows.</p>
        </section>
      </>
    );
  }

  const each = totals.people || 1;
  const until = startsOver(month).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });
  return (
    <>
      {head}
      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">Tokens used</span>
          <span className="stat-value"><CountUp value={totals.used} /></span>
          <span className="caption num">{totals.people === 1 ? 'by one person' : `by ${num(totals.people)} people, ${tokenCount(totals.used / each)} each`}</span>
        </div>
        <div className="card stat enter" style={i(2)}>
          <span className="stat-label">What that cost us</span>
          <span className="stat-value"><CountUp value={totals.cost} format="usd" /></span>
          <span className="caption num">{usd(totals.cost / each)} a person. Google’s free calls count as free.</span>
        </div>
        <div className="card stat enter" style={i(3)}>
          <span className="stat-label">Saved answers would have cost</span>
          <span className="stat-value"><CountUp value={totals.savedCost} format="usd" /></span>
          <span className="caption num">{num(totals.saved)} answers that were there already</span>
        </div>
        <div className="card stat enter" style={i(4)}>
          <span className="stat-label">At their limit</span>
          <span className="stat-value"><CountUp value={totals.reached} /></span>
          <span className="caption num">{totals.near ? `${num(totals.near)} more past ${NEARLY * 100}% of it` : `nobody else is past ${NEARLY * 100}% of it`}</span>
        </div>
      </section>

      <section className="grid grid-main section" style={{ alignItems: 'start' }}>
        <div className="stack">
          <div className="card enter" style={i(5)}>
            <div className="card-head"><h2 className="title-3">Tokens by person</h2><span className="footnote">{monthName(month)}{month === thisMonth() ? `, starts over on ${until}` : ''}</span></div>
            {people.length ? <People people={people} session={session} /> : <p className="footnote">Nobody has used a token in {monthName(month)} yet.</p>}
          </div>
          <div className="card enter" style={i(6)}>
            <div className="card-head"><h2 className="title-3">Tokens per day</h2><span className="footnote">{monthName(month)}</span></div>
            <StackedChart data={days} series={[{ key: 'tokens', label: 'Tokens', color: 'var(--accent)' }]} unit="count" title="Tokens per day" />
            <p className="caption" style={{ marginTop: 10 }}>Without searches of areas and venues. Their day isn’t kept, because it could tell who was where.</p>
          </div>
        </div>
        {known ? <Prices {...known} /> : null}
      </section>

      <section className="card section enter" style={i(6)}>
        <div className="card-head"><h2 className="title-3">New and saved answers</h2><span className="footnote">{monthName(month)}</span></div>
        {actions.length ? <AnswersTable rows={actions} used={totals.used} /> : <p className="footnote">Nothing yet.</p>}
      </section>
    </>
  );
}
