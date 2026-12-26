import Link from 'next/link';
import { Suspense, type CSSProperties, type ReactNode } from 'react';
import { requirePagePermission, type Session } from '@/lib/session';
import { spendSummary, dailySpend, byModel, topUsers, parseRange, rangeOptions, RANGES } from '@/lib/spend';
import { elevenLabsCredits } from '@/lib/credits';
import { connections } from '@/lib/connections';
import { getSetting } from '@/lib/settings';
import { heatOf, hotPlaces, jobStatus, type JobStatus } from '@/lib/discover';
import { jobLabel, readable } from '@/lib/providers';
import { manualGuides, totals, type ManualGuides } from '@/lib/guides';
import { thisMonth, tokenPeople, tokenTotals, type PersonTokens, type TokenTotals } from '@/lib/token-use';
import { usd, num, numCompact, ago } from '@/lib/format';
import { SpendChart } from '@/components/SpendChart';
import { ModelBars } from '@/components/ModelBars';
import { CreditCard } from '@/components/CreditCard';
import { LimitsBody } from '@/components/LimitsCard';
import { Segmented } from '@/components/Segmented';
import { CountUp } from '@/components/CountUp';
import { PageHead } from '@/components/PageHead';
import { Person, PersonAvatar, PersonName } from '@/components/Person';
import { tokenCount, TokenMeter } from '@/components/Tokens';
import { Delta } from '@/components/Delta';
import { FastLink } from '@/components/FastLink';
import { HeatBadge } from '@/components/Heat';
import { IconCheck, IconChevron, IconClock, IconPencil, IconStack, IconWarning } from '@/components/Icons';

export const metadata = { title: 'Overview' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;

/** Whether everything World Guide depends on is working, one line per kind of service. */
async function Services({ session }: { session: Session }) {
  const { groups, found } = await connections(session.cached);
  const failing = [...groups.flatMap((g) => g.items), ...found].filter((c) => c.health.state === 'failing');
  const seen = groups.flatMap((g) => {
    const working = g.items.filter((c) => c.health.state === 'ok').length;
    return working && !g.items.some((c) => c.health.state === 'failing') ? [{ title: g.title, working }] : [];
  });
  return (
    <>
      {failing.map((c) => (
        <FastLink key={c.id} href={`/connections#${c.id}`} className="mini-row">
          <span className="list-main"><strong>{c.name}</strong><span className="footnote">{c.usedFor}</span></span>
          <span className="badge bad"><IconWarning /> Failing</span>
        </FastLink>
      ))}
      {seen.map((g) => (
        <p key={g.title} className="row" style={{ padding: '6px 0', fontSize: '0.875rem' }}><i className="status-dot" aria-hidden /> <span className="list-main">{g.title}</span><span className="muted num">{g.working} working</span></p>
      ))}
    </>
  );
}

const Loading = ({ children }: { children: ReactNode }) => <p className="footnote" aria-busy>{children}</p>;

const JOB_BADGE: Record<JobStatus['state'], { tone: string; word: string; icon: typeof IconCheck }> = {
  ok: { tone: 'good', word: 'OK', icon: IconCheck },
  waiting: { tone: 'warn', word: 'Waiting', icon: IconClock },
  failed: { tone: 'bad', word: 'Failed', icon: IconWarning },
};
function JobBadge({ job: j, session }: { job: JobStatus; session: Session }) {
  const { tone, word, icon: Icon } = JOB_BADGE[j.state];
  return <span className={`badge ${tone}`} title={j.state === 'waiting' ? 'Today’s budget for searches is used up. It goes on tomorrow.' : session.mask(j.last_error, 'message') || undefined}><Icon /> {word}</span>;
}

/** Who is closest to their monthly limit. */
function TokensCard({ totals: t, people, session }: { totals: TokenTotals; people: PersonTokens[]; session: Session }) {
  return (
    <div className="card enter" style={i(6)}>
      <div className="card-head">
        <h2 className="title-3">Tokens this month</h2>
        <FastLink href="/tokens" className="btn plain small">See all <IconChevron width={11} height={11} /></FastLink>
      </div>
      {people.length ? (
        <>
          <p className="footnote num" style={{ marginBottom: 6 }}>
            {t.reached ? `${num(t.reached)} of ${num(t.people)} ${t.people === 1 ? 'person' : 'people'} ${t.reached === 1 ? 'is' : 'are'} at their limit.` : 'Nobody is at their limit.'}
            {t.savedCost ? ` Saved answers would have cost ${usd(t.savedCost)} more.` : null}
          </p>
          {people.map((p) => (
            <Link key={p.uid} href={`/users/${encodeURIComponent(p.uid)}`} prefetch={false} className="mini-row">
              <PersonAvatar user={p} session={session} />
              <span className="list-main"><strong><PersonName user={p} session={session} /></strong></span>
              <span className="token-use"><TokenMeter used={p.used} limit={p.limit} /><span className="caption num"><strong className="strong">{tokenCount(p.used)}</strong> of {tokenCount(p.limit)}</span></span>
            </Link>
          ))}
        </>
      ) : <p className="footnote">Nobody has used a token this month. The backend counts them from the deploy on that brings them.</p>}
    </div>
  );
}

/** What we made before anyone asked for it: the latest batches, and what was made one by one. */
function ManualCard({ manual }: { manual: ManualGuides }) {
  const t = totals(manual);
  const { batches, single, unreported } = manual;
  return (
    <div className="card enter" style={i(6)}>
      <div className="card-head">
        <h2 className="title-3">Manual guides</h2>
        <FastLink href="/guides" className="btn plain small">See all <IconChevron width={11} height={11} /></FastLink>
      </div>
      {t.guides ? (
        <>
          <p className="footnote num" style={{ marginBottom: 6 }}>{num(t.guides)} guides made by hand{t.cost ? ` for ${usd(t.cost)}` : ''}. People opened {num(manual.opened)} of them.</p>
          {unreported ? <div className="mini-row"><span className="tile quiet"><IconClock /></span><span className="list-main"><strong>{num(unreported.texts)} texts from a batch</strong><span className="footnote">{ago(unreported.at)}</span></span></div> : null}
          {batches.slice(0, 3).map((b) => (
            <div key={b.id} className="mini-row">
              <span className="tile"><IconStack /></span>
              <span className="list-main"><strong>{readable(b.id)}</strong><span className="footnote num">{num(b.guides)} guides · {ago(b.ended_at)}</span></span>
              <span className="list-value amount num">{usd(b.cost_usd)}</span>
            </div>
          ))}
          {single.guides ? (
            <div className="mini-row">
              <span className="tile"><IconPencil /></span>
              <span className="list-main"><strong>One by one</strong><span className="footnote num">{num(single.guides)} guides · {ago(single.last_at)}</span></span>
              <span className="list-value amount num">{usd(single.cost)}</span>
            </div>
          ) : null}
        </>
      ) : <p className="footnote">None yet. Guides that a batch writes ahead, and those an admin has written, are listed here.</p>}
    </div>
  );
}

export default async function Overview({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const session = await requirePagePermission('spend:read', '/');
  const range = parseRange((await searchParams).range);
  const days = RANGES[range];
  const { cached } = session;
  const month = thisMonth();
  const [summary, daily, models, top, credits, places, jobs, manual, [tokens, people]] = await Promise.all([
    cached(`spend:${days}`, () => spendSummary(days)),
    cached(`daily:${days}`, () => dailySpend(days)),
    cached(`models:${days}`, () => byModel(days)),
    cached(`top:${days}`, () => topUsers(days, { limit: 8 })),
    cached('credits', async () => {
      const plan = await getSetting('elevenlabs_credits');
      return { use: await elevenLabsCredits(plan), resetDay: plan?.resetDay ?? 1 };
    }),
    cached('hot', () => hotPlaces()),
    cached('jobs', () => jobStatus()),
    cached('manual-guides', manualGuides),
    cached(`tokens-overview:${month}`, () => Promise.all([tokenTotals(month), tokenPeople(month, 4)])),
  ]);
  // Background work and deleted accounts cost money, but nobody who is counted here spent it.
  const perUser = summary.activeUsers ? (summary.cost - summary.systemCost) / summary.activeUsers : 0;
  const prevPerUser = summary.prevActiveUsers ? (summary.prevCost - summary.prevSystemCost) / summary.prevActiveUsers : 0;
  const perGuide = summary.guides ? summary.guideCost / summary.guides : 0;
  const prevPerGuide = summary.prevGuides ? summary.prevGuideCost / summary.prevGuides : 0;
  const trending = places.filter((p) => heatOf(p.score, p.level)).slice(0, 5);

  return (
    <>
      <PageHead title="Overview" about="What World Guide spends on AI and Maps calls, per provider and per user.">
        <Segmented label="Date range" value={range} options={rangeOptions((k) => `/?range=${k}`)} />
      </PageHead>

      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">Total spend</span>
          <span className="stat-value"><CountUp value={summary.cost} format="usd" /></span>
          <Delta current={summary.cost} previous={summary.prevCost} />
        </div>
        <div className="card stat enter" style={i(2)}>
          <span className="stat-label">Active users</span>
          <span className="stat-value"><CountUp value={summary.activeUsers} /></span>
          <Delta current={summary.activeUsers} previous={summary.prevActiveUsers} upIsGood />
        </div>
        <div className="card stat enter" style={i(3)}>
          <span className="stat-label">Cost per active user</span>
          <span className="stat-value"><CountUp value={perUser} format="usd" /></span>
          <Delta current={perUser} previous={prevPerUser} />
        </div>
        <div className="card stat enter" style={i(4)}>
          <span className="stat-label">Cost per guide</span>
          <span className="stat-value">{usd(perGuide, true)}</span>
          <Delta current={perGuide} previous={prevPerGuide} />
        </div>
      </section>

      <section className="grid grid-main section">
        <div className="card fill enter" style={i(5)}>
          <div className="card-head">
            <h2 className="title-3">Daily spend</h2>
            <span className="footnote num">{num(summary.guides)} guides · {numCompact(summary.inputTokens + summary.outputTokens)} AI tokens · {numCompact(summary.characters)} characters spoken</span>
          </div>
          <SpendChart data={daily} />
        </div>
        <div className="card enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">By model</h2><span className="footnote">last {days} days</span></div>
          <ModelBars models={models} empty="No usage in this period." limit={6} />
        </div>
      </section>

      {/* These two wait for the backend or count every trace, so the rest of the page doesn't wait for them. */}
      <section className="grid grid-3 section">
        <div className="card enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">Spending limits</h2><span className="footnote">this month</span></div>
          <Suspense fallback={<Loading>Asking the backend</Loading>}><LimitsBody session={session} /></Suspense>
        </div>
        <CreditCard use={credits.use} resetDay={credits.resetDay} canEdit={session.can('appusers:write')} />
        <div className="card enter" style={i(6)}>
          <div className="card-head">
            <h2 className="title-3">Connections</h2>
            <FastLink href="/connections" className="btn plain small">See all <IconChevron width={11} height={11} /></FastLink>
          </div>
          <Suspense fallback={<Loading>Checking</Loading>}><Services session={session} /></Suspense>
        </div>
      </section>

      <section className="grid grid-2 section">
        <TokensCard totals={tokens} people={people} session={session} />
        <ManualCard manual={manual} />
      </section>

      <section className="grid grid-2 section">
        <div className="card enter" style={i(6)}>
          <div className="card-head">
            <h2 className="title-3">Trending now</h2>
            <FastLink href="/discover" className="btn plain small">See all <IconChevron width={11} height={11} /></FastLink>
          </div>
          {trending.length ? trending.map((p) => (
            <FastLink key={p.id} href={`/discover#place-${encodeURIComponent(p.id)}`} className="mini-row">
              <span className="list-main"><strong>{p.name}</strong><span className="footnote">{[p.reasons[0], p.city].filter(Boolean).join(' · ') || 'City unknown'}</span></span>
              <HeatBadge heat={heatOf(p.score, p.level)} />
            </FastLink>
          )) : <p className="footnote">No place is trending yet. World Guide looks an area up when someone opens it in the app.</p>}
        </div>
        <div className="card enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">Background jobs</h2><span className="footnote">last 30 days</span></div>
          {jobs.length ? jobs.map((j) => (
            <div key={j.job} className="mini-row">
              <span className="list-main">
                <strong>{jobLabel(j.job)}</strong>
                <span className="footnote">{[ago(j.last_at), `${num(j.runs)} runs`, j.failed ? `${num(j.failed)} failed` : null, j.cost ? usd(j.cost) : null].filter(Boolean).join(' · ')}</span>
              </span>
              <JobBadge job={j} session={session} />
            </div>
          )) : <p className="footnote">Nothing has run yet. Looking for events and trends starts when someone opens an area in the app.</p>}
        </div>
      </section>

      <section className="card section enter" style={i(6)}>
        <div className="card-head">
          <h2 className="title-3">Top spenders</h2>
          <FastLink href={`/users?range=${range}`} className="btn plain small">See all <IconChevron width={11} height={11} /></FastLink>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>User</th><th>Plan</th><th className="r">Guides</th><th className="r">Spend ({days}d)</th><th className="r">Last active</th></tr>
            </thead>
            <tbody>
              {top.map((u) => (
                <tr key={u.uid}>
                  {/* Not prefetched: opening a user is recorded in the audit log. */}
                  <td><Link className="cell-link" href={`/users/${encodeURIComponent(u.uid)}`} prefetch={false}><Person user={u} session={session} /></Link></td>
                  <td>{u.plan === 'subscriber' ? <span className="badge sub">Plus</span> : <span className="badge">Free</span>}</td>
                  <td className="r">{num(u.guides)}</td>
                  <td className="r strong">{usd(u.cost)}</td>
                  <td className="r muted">{u.last_at ? ago(u.last_at) : `not in ${days} days`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
