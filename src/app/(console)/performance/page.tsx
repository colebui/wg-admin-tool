import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { parseRange, rangeOptions, RANGES } from '@/lib/spend';
import {
  perfSummary, stepStats, routeStats, typicalGeneration, dailyLatency, topFailures, slowTraces, hasTraces, releaseDays, nobodyLabel, routeLabel, spanLabel, STEP_LABEL,
  MIN_PRIOR_SAMPLE, type Anatomy,
} from '@/lib/traces';
import { appSpeed, guideSpeed, pageSpeed } from '@/lib/speed';
import { syncStatus, NOT_DEPLOYED } from '@/lib/worldguide';
import { duration, pct, num, usd, ago, date } from '@/lib/format';
import { Segmented } from '@/components/Segmented';
import { PageHead } from '@/components/PageHead';
import { Delta } from '@/components/Delta';
import { GuideBadge } from '@/components/GuideBadge';
import { Person } from '@/components/Person';
import { LatencyChart } from '@/components/LatencyChart';
import { Versus, VersusLegend, verdictLine, Waits } from '@/components/Versus';
import { Waterfall } from '@/components/Waterfall';
import { TraceStatus } from '@/components/TraceStatus';
import { IconPulse, IconWarning } from '@/components/Icons';

export const metadata = { title: 'Performance' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;
const rate = (n: number, d: number) => (d ? n / d : null);

/** Which steps of a typical guide start before Claude has finished writing. */
function overlapNote({ rows }: Anatomy): string {
  const llm = rows.find((r) => r.step === 'llm');
  const early = llm ? rows.filter((r) => r !== llm && r.start > llm.start && r.start < llm.start + llm.duration * 0.9) : [];
  if (!early.length) return 'Photos and narration start once the text is written, so the slower of the two sets the end of the request.';
  const names = [...new Set(early.map((r) => spanLabel(r.name, r.step)))];
  return `${names.join(' and ')} ${names.length > 1 ? 'start' : 'starts'} while Claude is still writing. Steps overlap, so they don’t add up to the total.`;
}

export default async function PerformancePage({ searchParams }: { searchParams: Promise<{ range?: string; show?: string }> }) {
  const session = await requirePagePermission('traces:read', '/performance');
  const { cached } = session;
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const days = RANGES[range];
  const errorsOnly = sp.show === 'errors';
  const about = 'How long people wait for each part of a guide, where the time goes, and what fails. Straight from the backend’s OpenTelemetry traces.';

  if (!(await cached('has-traces', hasTraces))) {
    const sync = (await cached('sync', syncStatus)).find((s) => s.stream === 'traces');
    return (
      <>
        <PageHead title="Performance" about={about} />
        <section className="card enter empty" style={i(1)}>
          <IconPulse />
          <h2 className="title-3">No traces yet</h2>
          <p>
            {sync?.last_error === NOT_DEPLOYED
              ? 'The World Guide backend is reachable but has no /traces endpoint yet. Deploy the backend with OpenTelemetry tracing, open a place in the app, and run a sync.'
              : 'Traces arrive with the next World Guide sync after the backend serves a guide. Each guide request becomes one trace with a span per step.'}
          </p>
        </section>
      </>
    );
  }

  const [{ current: s, previous: prev }, guides, phone, pages, steps, routes, daily, releases, failures, slow] = await Promise.all([
    cached(`perf:${days}`, () => perfSummary(days)),
    cached('speed:guides', () => guideSpeed()),
    cached('speed:phone', () => appSpeed()),
    pageSpeed(), // this console's own timings don't count as a change to the data, so this one is always asked
    cached(`steps:${days}`, () => stepStats(days)),
    cached(`routes:${days}`, () => routeStats(days)),
    cached(`latency:${days}`, () => dailyLatency(days)),
    cached('releases', releaseDays),
    cached(`failures:${days}`, () => topFailures(days)),
    cached(`slow:${days}:${errorsOnly}`, () => slowTraces(days, { errorsOnly, limit: 12 })),
  ]);
  const typical = await cached(`typical:${days}:${guides.release}`, () => typicalGeneration(days, guides.release));
  const priorOk = prev.generations >= MIN_PRIOR_SAMPLE;
  const errRate = rate(s.errors, s.requests);
  const there = rate(s.hits + s.ahead, s.hits + s.ahead + s.generations);
  const maxP95 = Math.max(1, ...steps.map((x) => x.p95));

  return (
    <>
      <PageHead title="Performance" about={about}>
        <Segmented label="Date range" value={range} options={rangeOptions((k) => `/performance?${new URLSearchParams({ range: k, ...(errorsOnly ? { show: 'errors' } : {}) })}`)} />
      </PageHead>

      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">New guide text, median</span>
          <span className="stat-value">{duration(s.p50Gen)}</span>
          <span className="caption">{s.firstWords !== null ? `first words after ${duration(s.firstWords)}` : `${num(s.generations)} written`}</span>
        </div>
        <div className="card stat enter" style={i(2)}>
          <span className="stat-label">New guide text, p95</span>
          <span className="stat-value">{duration(s.p95Gen)}</span>
          <Delta current={s.p95Gen} previous={priorOk ? prev.p95Gen : null} />
        </div>
        <div className="card stat enter" style={i(3)}>
          <span className="stat-label">Text already there</span>
          <span className="stat-value">{there === null ? '—' : pct(there, 0)}</span>
          <span className="caption">{s.ahead ? `saved ${duration(s.p50Hit)} · written ahead ${duration(s.p50Ahead)}` : `saved guides in ${duration(s.p50Hit)}`}</span>
        </div>
        <div className="card stat enter" style={i(4)}>
          <span className="stat-label">Failed requests</span>
          <span className="stat-value">{errRate === null ? '—' : pct(errRate)}</span>
          <Delta current={errRate} previous={priorOk ? rate(prev.errors, prev.requests) : null} points />
        </div>
      </section>

      <section className="grid grid-2 section">
        <div className="card enter" style={i(5)}>
          <div className="card-head">
            <h2 className="title-3">Before and now: the backend</h2>
            <span className="footnote">{guides.release ? `${guides.release}, live since ${date(guides.since)}` : 'no new release yet'}</span>
          </div>
          <p className="subhead" style={{ marginBottom: 12 }}>{verdictLine(guides.rows)}</p>
          <VersusLegend />
          <Versus rows={guides.rows} />
        </div>
        <div className="card enter" style={i(6)}>
          <div className="card-head">
            <h2 className="title-3">Before and now: on the phone</h2>
            <span className="footnote">{phone.release ? `app ${phone.release}` : null}</span>
          </div>
          {phone.rows.length ? (
            <>
              <p className="subhead" style={{ marginBottom: 12 }}>Timed by the app, from the tap to the screen. Network and drawing are included.</p>
              {phone.previous !== null ? <><VersusLegend /><Versus rows={phone.rows} /></> : <Waits rows={phone.rows} />}
            </>
          ) : <p className="footnote">The app hasn’t sent any timings yet. They start with the version that measures them.</p>}
        </div>
      </section>

      <section className="grid grid-main section">
        <div className="stack">
          <div className="card fill enter" style={i(6)}>
            <div className="card-head">
              <h2 className="title-3">New guides, day by day</h2>
              <span className="footnote num">{num(s.generations)} written by Claude</span>
            </div>
            <LatencyChart data={daily} releases={releases} />
            <p className="caption" style={{ marginTop: 10 }}>From the tap reaching the backend until all the text is there{s.ahead ? `. Without the ${num(s.ahead)} whose text was written ahead` : ''}.</p>
          </div>
          <div className="card enter" style={i(6)}>
            <div className="card-head">
              <h2 className="title-3">Anatomy of a typical new guide</h2>
              <span className="footnote">median of {num(typical.n)}{typical.release ? ` on ${typical.release}` : ''}</span>
            </div>
            {typical.rows.length ? (
              <>
                <Waterfall
                  label="Typical guide generation"
                  total={typical.total}
                  rows={typical.rows.map((r) => ({
                    id: `${r.step}-${r.name}-${r.nth}`,
                    label: `${spanLabel(r.name, r.step)}${r.nth > 1 ? ' again' : ''}`,
                    caption: r.share < 0.95 ? `${Math.round(r.share * 100)}% of guides` : undefined,
                    depth: 1,
                    start: r.start,
                    duration: r.duration,
                  }))}
                />
                <p className="caption" style={{ marginTop: 12 }}>{overlapNote(typical)} Total median {duration(typical.total)}.</p>
              </>
            ) : <p className="footnote">No successful generations in this period.</p>}
          </div>
        </div>
        <div className="stack">
          <div className="card enter" style={i(6)}>
            <div className="card-head">
              <h2 className="title-3">By step</h2>
              <span className="footnote">of a guide, p95</span>
            </div>
            <div className="hbars">
              {steps.map((x) => (
                <div key={x.step}>
                  <div className="hbar-top">
                    <strong className="strong">{STEP_LABEL[x.step] ?? x.step}</strong>
                    <span className="num strong">{duration(x.p95)}</span>
                  </div>
                  <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(x.p95 / maxP95) * 100}%`, background: 'var(--accent)' }} /></div>
                  <div className="caption num row wrap" style={{ marginTop: 4, gap: 6 }}>
                    median {duration(x.p50)} · {num(x.calls)} calls
                    {x.errors ? <span className="badge bad" style={{ height: 18 }}><IconWarning /> {pct(x.errors / x.calls)} failed</span> : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="card enter" style={i(6)}>
            <div className="card-head">
              <h2 className="title-3">Top failures</h2>
              <span className="footnote">failed steps</span>
            </div>
            {failures.length === 0 ? <p className="footnote">Nothing failed in this period.</p> : failures.map((f) => (
              <Link key={`${f.step}-${f.error_type}`} href={`/performance/${f.last_trace}`} prefetch={false} className="mini-row">
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong className="strong">{STEP_LABEL[f.step ?? ''] ?? f.name}</strong>
                  <span className="caption" style={{ display: 'block', overflowWrap: 'anywhere' }}>
                    <span className="mono">{f.error_type ?? 'error'}</span>{f.message ? ` · ${session.mask(f.message, 'message')}` : ''} · last {ago(f.last_at)}
                  </span>
                </span>
                <span className="badge bad"><IconWarning /> {num(f.count)}</span>
              </Link>
            ))}
          </div>
        </div>
      </section>

      <section className="card section enter" style={i(6)}>
        <div className="card-head">
          <h2 className="title-3">Every kind of request</h2>
          <span className="footnote num">last {days} days: {num(s.requests)} requests, {num(s.rejected)} turned away at a limit</span>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Request</th><th className="r">Requests</th><th className="r">Median</th><th className="r">p95</th><th className="r">Failed</th></tr></thead>
            <tbody>
              {routes.map((r) => (
                <tr key={r.route}>
                  <td><strong className="strong">{routeLabel(r.route)}</strong> <span className="caption mono">{r.route}</span></td>
                  <td className="r">{num(r.requests)}</td>
                  <td className="r strong">{duration(r.p50)}</td>
                  <td className="r">{duration(r.p95)}</td>
                  <td className="r">{r.errors ? pct(r.errors / r.requests) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card section enter" style={i(6)}>
        <div className="card-head">
          <h2 className="title-3">{errorsOnly ? 'Recent failed requests' : 'Slowest requests'}</h2>
          <Segmented label="Requests" value={errorsOnly ? 'errors' : 'slow'} options={[
            { value: 'slow', label: 'Slowest', href: `/performance?${new URLSearchParams({ range })}` },
            { value: 'errors', label: 'Failed', href: `/performance?${new URLSearchParams({ range, show: 'errors' })}` },
          ]} />
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>User</th><th>Request</th><th className="r">Duration</th><th className="r">Cost</th><th>Status</th><th className="r">When</th></tr>
            </thead>
            <tbody>
              {slow.map((t) => (
                <tr key={t.trace_id}>
                  <td>
                    {t.uid && t.uid !== 'deleted'
                      ? <Person user={{ ...t, uid: t.uid, is_anonymous: t.is_anonymous ?? true }} session={session} />
                      : <span className="muted">{nobodyLabel(t)}</span>}
                  </td>
                  <td>
                    {/* Not prefetched: opening a trace is recorded in the audit log. */}
                    <Link className="cell-link" href={`/performance/${t.trace_id}`} prefetch={false} style={{ display: 'block' }}>
                      {routeLabel(t.route)}<GuideBadge guide={t.guide} />
                      {t.tier === 'premium' ? <> <span className="badge sub">Premium</span></> : null}
                      <span className="caption mono" style={{ display: 'block' }}>{t.trace_id.slice(0, 12)}… · {t.span_count} spans</span>
                    </Link>
                  </td>
                  <td className="r strong">{duration(t.duration_ms)}</td>
                  <td className="r">{t.cost ? usd(t.cost, true) : '—'}</td>
                  <td><TraceStatus status={t.status} code={t.status_code} /></td>
                  <td className="r muted">{ago(t.occurred_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {slow.length === 0 ? <div className="empty">No {errorsOnly ? 'failed requests' : 'requests'} in this period.</div> : null}
      </section>

      <section className="card section enter" style={i(6)}>
        <div className="card-head">
          <h2 className="title-3">This dashboard</h2>
          <span className="footnote">last 30 days, timed in the browser</span>
        </div>
        {pages.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Page</th><th className="r">Clicks</th><th className="r">Click to page, median</th><th className="r">p95</th><th className="r">First opened</th><th className="r">Until drawn, median</th></tr></thead>
              <tbody>
                {pages.map((p) => (
                  <tr key={p.page}>
                    <td className="mono">{p.page}</td>
                    <td className="r">{num(p.opens)}</td>
                    <td className="r strong">{duration(p.p50)}</td>
                    <td className="r">{duration(p.p95)}</td>
                    <td className="r">{num(p.loads)}</td>
                    <td className="r">{duration(p.load_p50)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="footnote">Nothing measured yet. Every page opened here is timed from the click until it is drawn.</p>}
      </section>
    </>
  );
}
