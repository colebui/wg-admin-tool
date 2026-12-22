import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { parseRange, RANGES } from '@/lib/spend';
import { perfSummary, stepStats, typicalGeneration, dailyLatency, topFailures, slowTraces, hasTraces, spanLabel, STEP_LABEL, MIN_PRIOR_SAMPLE } from '@/lib/traces';
import { syncStatus, TRACES_NOT_DEPLOYED } from '@/lib/worldguide';
import { duration, pct, num, usd, ago, pctChange } from '@/lib/format';
import { Segmented } from '@/components/Segmented';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { LatencyChart } from '@/components/LatencyChart';
import { Waterfall } from '@/components/Waterfall';
import { TraceStatus } from '@/components/TraceStatus';
import { IconArrowDown, IconArrowUp, IconPulse, IconWarning } from '@/components/Icons';

export const metadata = { title: 'Performance' };

function Delta({ current, previous, upIsGood = false, points = false }: { current: number | null; previous: number | null; upIsGood?: boolean; points?: boolean }) {
  if (current === null || previous === null) return <span className="stat-delta flat">No prior data</span>;
  // Rates compare in percentage points; latencies compare relatively.
  const change = points ? current - previous : pctChange(current, previous);
  if (change === null || Math.abs(change) < 0.005) return <span className="stat-delta flat">No change</span>;
  const up = change > 0;
  const cls = up ? (upIsGood ? 'up-good' : 'up-bad') : upIsGood ? 'down-bad' : 'down-good';
  return (
    <span className={`stat-delta ${cls}`}>
      {up ? <IconArrowUp width={12} height={12} /> : <IconArrowDown width={12} height={12} />}
      {points ? `${Math.abs(change * 100).toFixed(1)} pts` : `${Math.abs(change * 100).toFixed(1)}%`} <span className="muted" style={{ fontWeight: 500 }}>vs prior</span>
    </span>
  );
}

const rate = (n: number, d: number) => (d ? n / d : null);

export default async function PerformancePage({ searchParams }: { searchParams: Promise<{ range?: string; show?: string }> }) {
  const session = await requirePagePermission('traces:read', '/performance');
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const days = RANGES[range];
  const errorsOnly = sp.show === 'errors';
  const p = session.privacy;

  if (!(await hasTraces())) {
    const sync = (await syncStatus()).find((s) => s.stream === 'traces');
    return (
      <>
        <div className="page-head enter"><div><h1 className="large-title">Performance</h1></div></div>
        <section className="card enter empty" style={{ '--i': 1 } as CSSProperties}>
          <IconPulse />
          <h2 className="title-3" style={{ color: 'var(--text)' }}>No traces yet</h2>
          <p className="footnote" style={{ maxWidth: '34em' }}>
            {sync?.last_error === TRACES_NOT_DEPLOYED
              ? 'The World Guide backend is reachable but has no /traces endpoint yet. Deploy the backend with OpenTelemetry tracing, open a place in the app, and run a sync.'
              : 'Traces arrive with the next World Guide sync after the backend serves a guide. Each guide request becomes one trace with a span per step.'}
          </p>
        </section>
      </>
    );
  }

  const [{ current: s, previous: prev }, steps, typical, daily, failures, slow] = await Promise.all([
    perfSummary(days), stepStats(days), typicalGeneration(days), dailyLatency(days), topFailures(days), slowTraces(days, { errorsOnly, limit: 12 }),
  ]);
  const priorOk = prev.generations >= MIN_PRIOR_SAMPLE;
  const errRate = rate(s.errors, s.requests);
  const prevErrRate = priorOk ? rate(prev.errors, prev.requests) : null;
  const hitRate = rate(s.hits, s.hits + s.generations);
  const prevHitRate = rate(prev.hits, prev.hits + prev.generations);
  const maxP95 = Math.max(1, ...steps.map((x) => x.p95));
  const qs = (patch: Record<string, string>) => new URLSearchParams({ range, ...(errorsOnly ? { show: 'errors' } : {}), ...patch }).toString();

  return (
    <>
      <div className="page-head enter">
        <div>
          <h1 className="large-title">Performance</h1>
          <p className="subhead">OpenTelemetry traces from the World Guide backend: how long each step of a guide takes, where it fails, and who waited longest.</p>
        </div>
        <Segmented label="Date range" value={range} options={Object.keys(RANGES).map((k) => ({ value: k, label: k.replace('d', ' days'), href: `/performance?${qs({ range: k })}` }))} />
      </div>

      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={{ '--i': 1 } as CSSProperties}>
          <span className="stat-label">New guide, p95</span>
          <span className="stat-value">{duration(s.p95Gen)}</span>
          <Delta current={s.p95Gen} previous={priorOk ? prev.p95Gen : null} />
        </div>
        <div className="card stat enter" style={{ '--i': 2 } as CSSProperties}>
          <span className="stat-label">New guide, median</span>
          <span className="stat-value">{duration(s.p50Gen)}</span>
          <span className="caption">{s.ttfc !== null ? `first words after ${duration(s.ttfc * 1000)}` : `${num(s.generations)} generated`}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 3 } as CSSProperties}>
          <span className="stat-label">Failed requests</span>
          <span className="stat-value">{errRate === null ? '—' : pct(errRate)}</span>
          <Delta current={errRate} previous={prevErrRate} points />
        </div>
        <div className="card stat enter" style={{ '--i': 4 } as CSSProperties}>
          <span className="stat-label">Served from cache</span>
          <span className="stat-value">{hitRate === null ? '—' : pct(hitRate, 0)}</span>
          <span className="caption">median {duration(s.p50Hit)} · {num(s.rejected)} hit a limit</span>
        </div>
      </section>

      <section className="grid grid-main" style={{ marginTop: 16, alignItems: 'start' }}>
        <div className="stack">
          <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
            <div className="card-head">
              <h2 className="title-3">New guide latency</h2>
              <span className="footnote num">{num(s.requests)} requests · {num(s.generations)} generated</span>
            </div>
            <LatencyChart data={daily} />
          </div>
          <div className="card enter" style={{ '--i': 7 } as CSSProperties}>
            <div className="card-head">
              <h2 className="title-3">Anatomy of a typical new guide</h2>
              <span className="footnote">median of {num(typical.n)} successful generations</span>
            </div>
            {typical.rows.length ? (
              <>
                <Waterfall
                  label="Typical guide generation"
                  total={typical.total}
                  rows={typical.rows.map((r) => ({
                    id: `${r.step}-${r.name}`,
                    label: spanLabel(r.name, r.step),
                    caption: r.share < 0.95 ? `${Math.round(r.share * 100)}% of guides` : undefined,
                    depth: 1,
                    start: r.start,
                    duration: r.duration,
                  }))}
                />
                <p className="caption" style={{ marginTop: 12 }}>
                  Photos and narration start together once the guide text is written, so the slower of the two sets the end of the request. Total median {duration(typical.total)}.
                </p>
              </>
            ) : <p className="footnote">No successful generations in this period.</p>}
          </div>
        </div>
        <div className="stack">
          <div className="card enter" style={{ '--i': 6 } as CSSProperties}>
            <div className="card-head">
              <h2 className="title-3">By step</h2>
              <span className="footnote">p95, last {days} days</span>
            </div>
            <div className="hbars">
              {steps.map((x, i) => (
                <div key={x.step}>
                  <div className="hbar-top">
                    <strong style={{ fontWeight: 600 }}>{STEP_LABEL[x.step] ?? x.step}</strong>
                    <span className="num" style={{ fontWeight: 600 }}>{duration(x.p95)}</span>
                  </div>
                  <div className="hbar-track">
                    <div className="hbar-fill" style={{ width: `${(x.p95 / maxP95) * 100}%`, background: 'var(--accent)', '--i': i } as CSSProperties} />
                  </div>
                  <div className="caption num" style={{ marginTop: 4, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    median {duration(x.p50)} · {num(x.calls)} calls
                    {x.errors ? <span className="badge bad" style={{ height: 18 }}><IconWarning /> {pct(x.errors / x.calls)} failed</span> : null}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div className="card enter" style={{ '--i': 8 } as CSSProperties}>
            <div className="card-head">
              <h2 className="title-3">Top failures</h2>
              <span className="footnote">failed steps</span>
            </div>
            {failures.length === 0 ? <p className="footnote">Nothing failed in this period.</p> : (
              <div className="stack" style={{ gap: 14 }}>
                {failures.map((f) => (
                  <Link key={`${f.step}-${f.error_type}`} href={`/performance/${f.last_trace}`} className="fail-row" style={{ display: 'block' }}>
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <strong style={{ fontWeight: 600 }}>{STEP_LABEL[f.step ?? ''] ?? f.name}</strong>
                      <span className="badge bad"><IconWarning /> {num(f.count)}</span>
                    </div>
                    <p className="caption" style={{ overflowWrap: 'anywhere' }}>
                      <span className="mono">{f.error_type ?? 'error'}</span>{f.message ? ` · ${f.message}` : ''} · last {ago(f.last_at)}
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="card enter" style={{ marginTop: 16, '--i': 9 } as CSSProperties}>
        <div className="card-head">
          <h2 className="title-3">{errorsOnly ? 'Recent failed requests' : 'Slowest requests'}</h2>
          <Segmented label="Show" value={errorsOnly ? 'errors' : 'slow'} options={[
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
                    {t.uid && t.uid !== 'deleted' ? (
                      <span className="row" style={{ gap: 10 }}>
                        <Avatar id={t.uid} name={p ? session.mask(t.display_name, 'name') : t.display_name} anonymous={t.is_anonymous ?? true} />
                        <span style={{ minWidth: 0 }}>
                          <span style={{ display: 'block' }}>{t.is_anonymous || !t.display_name ? 'Guest user' : <Sensitive value={t.display_name} kind="name" privacy={p} />}</span>
                          <span className="caption"><Sensitive value={t.email ?? t.uid} kind={t.email ? 'email' : 'id'} privacy={p} /></span>
                        </span>
                      </span>
                    ) : <span className="muted">{t.uid === 'deleted' ? 'Deleted account' : 'Not signed in'}</span>}
                  </td>
                  <td>
                    <Link className="cell-link" href={`/performance/${t.trace_id}`} style={{ display: 'block' }}>
                      {t.route === '/itineraryChat' ? 'Trip planner' : t.route === '/streamPlaceContent' ? 'Streamed guide' : 'Guide'}{' '}
                      {t.cache === 'hit' ? <span className="badge">Cached</span> : t.cache === 'miss' ? <span className="badge sub">New</span> : null}
                      {t.tier === 'premium' ? <> <span className="badge sub">Premium</span></> : null}
                      <span className="caption mono" style={{ display: 'block' }}>{t.trace_id.slice(0, 12)}… · {t.span_count} spans</span>
                    </Link>
                  </td>
                  <td className="r" style={{ fontWeight: 600 }}>{duration(t.duration_ms)}</td>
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
    </>
  );
}
