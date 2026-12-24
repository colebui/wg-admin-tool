import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { spendSummary, dailySpend, byModel, topUsers, parseRange, rangeOptions, RANGES } from '@/lib/spend';
import { elevenLabsCredits } from '@/lib/credits';
import { getSetting } from '@/lib/settings';
import { heatOf, hotPlaces, jobStatus } from '@/lib/discover';
import { jobLabel } from '@/lib/providers';
import { usd, num, numCompact, ago, duration } from '@/lib/format';
import { SpendChart } from '@/components/SpendChart';
import { ModelBars } from '@/components/ModelBars';
import { CreditCard } from '@/components/CreditCard';
import { Segmented } from '@/components/Segmented';
import { CountUp } from '@/components/CountUp';
import { PageHead } from '@/components/PageHead';
import { Person } from '@/components/Person';
import { Delta } from '@/components/Delta';
import { FastLink } from '@/components/FastLink';
import { HeatBadge } from '@/components/Heat';
import { IconCheck, IconChevron, IconClock, IconWarning } from '@/components/Icons';

export const metadata = { title: 'Overview' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;

export default async function Overview({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const session = await requirePagePermission('spend:read', '/');
  const range = parseRange((await searchParams).range);
  const days = RANGES[range];
  const { cached } = session;
  const [summary, daily, models, top, credits, places, jobs] = await Promise.all([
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
  ]);
  // Scheduled jobs (uid "system") cost money but aren't anyone's usage, so they stay out of the per-user figure.
  const perUser = summary.activeUsers ? (summary.cost - summary.systemCost) / summary.activeUsers : 0;
  const prevPerUser = summary.prevActiveUsers ? (summary.prevCost - summary.prevSystemCost) / summary.prevActiveUsers : 0;
  const perGuide = summary.guides ? summary.cost / summary.guides : 0;
  const prevPerGuide = summary.prevGuides ? summary.prevCost / summary.prevGuides : 0;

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
        <div className="card enter" style={i(5)}>
          <div className="card-head">
            <h2 className="title-3">Daily spend</h2>
            <span className="footnote num">{num(summary.guides)} guides · {numCompact(summary.inputTokens + summary.outputTokens)} tokens · {numCompact(summary.characters)} characters spoken</span>
          </div>
          <SpendChart data={daily} />
        </div>
        <div className="card enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">By model</h2><span className="footnote">last {days} days</span></div>
          <ModelBars models={models} empty="No usage in this period." />
        </div>
      </section>

      <section className="grid grid-3 section">
        <CreditCard use={credits.use} resetDay={credits.resetDay} canEdit={session.can('appusers:write')} />
        <div className="card enter" style={i(6)}>
          <div className="card-head">
            <h2 className="title-3">Trending now</h2>
            <FastLink href="/discover" className="btn plain small">See all <IconChevron width={11} height={11} /></FastLink>
          </div>
          {places.length ? places.slice(0, 5).map((p) => (
            <FastLink key={p.id} href={`/discover#place-${encodeURIComponent(p.id)}`} className="mini-row">
              <span className="list-main"><strong>{p.name}</strong><span className="footnote">{p.city ?? 'City unknown'}</span></span>
              <HeatBadge heat={heatOf(p.score, p.level)} />
            </FastLink>
          )) : <p className="footnote">No place is trending yet. The hot meter fills this in after its first run.</p>}
        </div>
        <div className="card enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">Background jobs</h2><span className="footnote">last 30 days</span></div>
          {jobs.length ? jobs.map((j) => (
            <div key={j.job} className="mini-row">
              <span className="list-main">
                <strong>{jobLabel(j.job)}</strong>
                <span className="footnote">{ago(j.last_at)}, took {duration(j.last_ms)} · {num(j.runs)} runs{j.cost ? ` · ${usd(j.cost)}` : ''}</span>
              </span>
              {j.last_ok
                ? <span className="badge good"><IconCheck /> OK</span>
                : <span className="badge bad" title={j.last_error ?? undefined}><IconWarning /> Failed</span>}
            </div>
          )) : <p className="footnote row"><IconClock width={16} height={16} /> No job has run yet.</p>}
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
                  <td className="r muted">{ago(u.last_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
