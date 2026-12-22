import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { spendSummary, dailySpend, byModel, topUsers, parseRange, RANGES, PROVIDER_LABEL, type Provider } from '@/lib/spend';
import { usd, num, numCompact, pctChange, ago } from '@/lib/format';
import { SpendChart } from '@/components/SpendChart';
import { Segmented } from '@/components/Segmented';
import { CountUp } from '@/components/CountUp';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { IconArrowDown, IconArrowUp, IconChevron } from '@/components/Icons';

export const metadata = { title: 'Overview' };

const SERIES_COLOR: Record<Provider, string> = { openai: 'var(--series-1)', elevenlabs: 'var(--series-2)', google: 'var(--series-3)', anthropic: 'var(--series-4)' };
const OP_LABEL: Record<string, string> = { place_content: 'Guide text', tts: 'Narration', place_details: 'Place lookup', itinerary_chat: 'Trip planner' };

function Delta({ current, previous, upIsGood = false }: { current: number; previous: number; upIsGood?: boolean }) {
  const p = pctChange(current, previous);
  if (p === null || Math.abs(p) < 0.005) return <span className="stat-delta flat">No change</span>;
  const up = p > 0;
  const cls = up ? (upIsGood ? 'up-good' : 'up-bad') : upIsGood ? 'down-bad' : 'down-good';
  return (
    <span className={`stat-delta ${cls}`}>
      {up ? <IconArrowUp width={12} height={12} /> : <IconArrowDown width={12} height={12} />}
      {Math.abs(p * 100).toFixed(1)}% <span className="muted" style={{ fontWeight: 500 }}>vs prior</span>
    </span>
  );
}

export default async function Overview({ searchParams }: { searchParams: Promise<{ range?: string }> }) {
  const session = await requirePagePermission('spend:read', '/');
  const range = parseRange((await searchParams).range);
  const days = RANGES[range];
  const [summary, daily, models, top] = await Promise.all([spendSummary(days), dailySpend(days), byModel(days), topUsers(days, { limit: 8 })]);
  const perUser = summary.activeUsers ? summary.cost / summary.activeUsers : 0;
  const prevPerUser = summary.prevActiveUsers ? summary.prevCost / summary.prevActiveUsers : 0;
  const perGuide = summary.guides ? summary.cost / summary.guides : 0;
  const prevPerGuide = summary.prevGuides ? summary.prevCost / summary.prevGuides : 0;
  const maxModel = Math.max(...models.map((m) => m.cost), 0.0001);

  return (
    <>
      <div className="page-head enter">
        <div>
          <h1 className="large-title">Overview</h1>
          <p className="subhead">What World Guide spends on AI and Maps calls, per provider and per user.</p>
        </div>
        <Segmented
          label="Date range"
          value={range}
          options={Object.keys(RANGES).map((k) => ({ value: k, label: k.replace('d', ' days'), href: `/?range=${k}` }))}
        />
      </div>

      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={{ '--i': 1 } as CSSProperties}>
          <span className="stat-label">Total spend</span>
          <span className="stat-value"><CountUp value={summary.cost} format="usd" /></span>
          <Delta current={summary.cost} previous={summary.prevCost} />
        </div>
        <div className="card stat enter" style={{ '--i': 2 } as CSSProperties}>
          <span className="stat-label">Active users</span>
          <span className="stat-value"><CountUp value={summary.activeUsers} /></span>
          <Delta current={summary.activeUsers} previous={summary.prevActiveUsers} upIsGood />
        </div>
        <div className="card stat enter" style={{ '--i': 3 } as CSSProperties}>
          <span className="stat-label">Cost per active user</span>
          <span className="stat-value">{usd(perUser)}</span>
          <Delta current={perUser} previous={prevPerUser} />
        </div>
        <div className="card stat enter" style={{ '--i': 4 } as CSSProperties}>
          <span className="stat-label">Cost per guide</span>
          <span className="stat-value">{usd(perGuide, true)}</span>
          <Delta current={perGuide} previous={prevPerGuide} />
        </div>
      </section>

      <section className="grid grid-main" style={{ marginTop: 16 }}>
        <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
          <div className="card-head">
            <h2 className="title-3">Daily spend</h2>
            <span className="footnote num">{num(summary.guides)} guides · {numCompact(summary.inputTokens + summary.outputTokens)} tokens · {numCompact(summary.characters)} TTS chars</span>
          </div>
          <SpendChart data={daily} />
        </div>
        <div className="card enter" style={{ '--i': 6 } as CSSProperties}>
          <div className="card-head">
            <h2 className="title-3">By model</h2>
            <span className="footnote">last {days} days</span>
          </div>
          <div className="hbars">
            {models.map((m, i) => (
              <div key={`${m.model}-${m.operation}`}>
                <div className="hbar-top">
                  <span className="row" style={{ gap: 8, minWidth: 0 }}>
                    <i className="swatch" style={{ background: SERIES_COLOR[m.provider] }} />
                    <span style={{ minWidth: 0 }}>
                      <strong style={{ fontWeight: 600 }}>{m.model}</strong>{' '}
                      <span className="footnote">{OP_LABEL[m.operation] ?? m.operation}</span>
                    </span>
                  </span>
                  <span className="num" style={{ fontWeight: 600 }}>{usd(m.cost)}</span>
                </div>
                <div className="hbar-track">
                  <div className="hbar-fill" style={{ width: `${(m.cost / maxModel) * 100}%`, background: SERIES_COLOR[m.provider], '--i': i } as CSSProperties} />
                </div>
                <div className="caption num" style={{ marginTop: 4 }}>
                  {num(m.calls)} calls ·{' '}
                  {m.operation === 'place_content' || m.operation === 'itinerary_chat'
                    ? `${numCompact(m.input_tokens)} in / ${numCompact(m.output_tokens)} out tokens`
                    : m.operation === 'tts'
                      ? `${numCompact(m.characters)} characters`
                      : `${num(m.requests)} requests`}{' '}
                  · {PROVIDER_LABEL[m.provider]}
                </div>
              </div>
            ))}
            {models.length === 0 ? <p className="footnote">No usage in this period.</p> : null}
          </div>
        </div>
      </section>

      <section className="card enter" style={{ marginTop: 16, '--i': 7 } as CSSProperties}>
        <div className="card-head">
          <h2 className="title-3">Top spenders</h2>
          <Link href={`/users?range=${range}`} className="btn plain">See all <IconChevron width={12} height={12} /></Link>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>User</th><th>Plan</th><th className="r">Guides</th><th className="r">Spend ({days}d)</th><th className="r">Last active</th></tr>
            </thead>
            <tbody>
              {top.map((u) => (
                <tr key={u.uid}>
                  <td>
                    <Link className="cell-link" href={`/users/${encodeURIComponent(u.uid)}`}>
                      <Avatar id={u.uid} name={session.privacy ? session.mask(u.display_name, 'name') : u.display_name} anonymous={u.is_anonymous} />
                      <span style={{ minWidth: 0 }}>
                        <span style={{ display: 'block' }}>{u.is_anonymous ? 'Guest user' : <Sensitive value={u.display_name} kind="name" privacy={session.privacy} />}</span>
                        <span className="caption"><Sensitive value={u.email ?? u.uid} kind={u.email ? 'email' : 'id'} privacy={session.privacy} /></span>
                      </span>
                    </Link>
                  </td>
                  <td>{u.plan === 'subscriber' ? <span className="badge sub">Plus</span> : <span className="badge">Free</span>}</td>
                  <td className="r">{num(u.guides)}</td>
                  <td className="r" style={{ fontWeight: 600 }}>{usd(u.cost)}</td>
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
