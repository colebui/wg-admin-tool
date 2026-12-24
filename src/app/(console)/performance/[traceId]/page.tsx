import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import { auditView, requirePagePermission } from '@/lib/session';
import { getTrace, traceSpans, traceCost, nobodyLabel, routeLabel, spanLabel, type SpanRow } from '@/lib/traces';
import { duration, dateTime, num, numCompact, usd } from '@/lib/format';
import { operationLabel } from '@/lib/providers';
import { maskJson, maskPlacePath } from '@/lib/mask';
import { Sensitive } from '@/components/Sensitive';
import { Person } from '@/components/Person';
import { FastLink } from '@/components/FastLink';
import { Waterfall } from '@/components/Waterfall';
import { TraceStatus } from '@/components/TraceStatus';
import { IconBack } from '@/components/Icons';

export const metadata = { title: 'Trace' };

/** A short, human caption for a span: tokens for GenAI, status for HTTP, cache result for lookups. */
function caption(s: SpanRow): string | undefined {
  const a = s.attributes;
  if (typeof a['gen_ai.usage.output_tokens'] === 'number') {
    return `${numCompact(Number(a['gen_ai.usage.input_tokens'] ?? 0))} in / ${numCompact(Number(a['gen_ai.usage.output_tokens']))} out tokens`;
  }
  if (typeof a['wg.tts.characters'] === 'number' && s.depth === 1) {
    return `${numCompact(Number(a['wg.tts.characters']))} chars${typeof a['wg.tts.credits'] === 'number' ? `, ${numCompact(a['wg.tts.credits'])} credits` : ''}`;
  }
  if (a['wg.cache']) return String(a['wg.cache']);
  if (a['wg.rejected']) return String(a['wg.rejected']);
  if (a['wg.app_check']) return a['wg.app_check'] === 'valid' ? 'from the app' : `app check ${String(a['wg.app_check'])}`;
  if (typeof a['http.response.status_code'] === 'number' && s.depth > 0) return String(a['http.response.status_code']);
  if (s.depth === 1 && s.step) return spanLabel(s.name, s.step);
  return undefined;
}

function SpanDetail({ s, privacy }: { s: SpanRow; privacy: boolean }): ReactNode {
  const attrs = maskJson(s.attributes, privacy) as Record<string, unknown>;
  if (typeof attrs['url.path'] === 'string') attrs['url.path'] = maskPlacePath(attrs['url.path'], privacy);
  const entries = Object.entries(attrs).sort(([a], [b]) => a.localeCompare(b));
  return (
    <>
      <dl className="kv">
        <dt>kind</dt><dd>{s.kind}</dd>
        <dt>start</dt><dd>+{duration(s.start_offset_ms)}</dd>
        <dt>status</dt><dd>{s.status}{s.status_message ? ` (${s.status_message})` : ''}</dd>
        {entries.map(([k, v]) => <FragmentKV key={k} k={k} v={v} />)}
      </dl>
      {s.events.length ? (
        <div>
          <p className="caption" style={{ marginBottom: 4 }}>Events</p>
          <dl className="kv wf-events">
            {s.events.map((e, i) => (
              <FragmentKV key={i} k={`+${duration(e.offsetMs)} ${e.name}`} v={Object.entries(maskJson(e.attributes, privacy) as Record<string, unknown>).map(([k, v]) => `${k}=${String(v)}`).join('  ') || '—'} />
            ))}
          </dl>
        </div>
      ) : null}
    </>
  );
}

const FragmentKV = ({ k, v }: { k: string; v: unknown }) => (
  <>
    <dt>{k}</dt>
    <dd>{Array.isArray(v) ? v.join(', ') : String(v)}</dd>
  </>
);

export default async function TracePage({ params }: { params: Promise<{ traceId: string }> }) {
  const session = await requirePagePermission('traces:read', '/performance/[traceId]');
  const id = (await params).traceId;
  if (!/^[0-9a-f]{32}$/.test(id)) notFound();
  const trace = await getTrace(id);
  if (!trace) notFound();
  // A trace ties a person to a place and a time, so opening one is recorded like opening a user. Not whose it
  // was: the trace forgets that after 30 days, and the audit log never could.
  await auditView(session, { action: 'trace.view', targetType: 'trace', targetId: id, details: { masked: session.privacy } });

  const [spans, cost] = await Promise.all([traceSpans(id), trace.request_id ? traceCost(trace.request_id) : Promise.resolve([])]);
  const p = session.privacy;
  const reader = [['First words', trace.first_words_ms], ['Photos', trace.photos_ms], ['Narration can start', trace.first_audio_ms], ['All the text', trace.complete_ms]] as const;
  const milestones = trace.cache !== 'hit' ? reader.filter(([, ms]) => ms !== null).toSorted(([, a], [, b]) => a! - b!) : []; // a saved guide comes in one go
  const failed = spans.filter((s) => s.status === 'error' && s.depth > 0);
  const totalCost = cost.reduce((a, c) => a + c.cost_usd, 0);

  return (
    <>
      <FastLink href="/performance" className="btn plain enter" style={{ marginLeft: -8, marginBottom: 8 }}><IconBack width={14} height={14} /> Performance</FastLink>

      <section className="card enter" style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 className="title-2">
            {routeLabel(trace.route)}{' '}
            {trace.cache === 'hit' ? <span className="badge">Saved</span> : trace.cache === 'miss' ? <span className="badge sub">New</span> : null}
          </h1>
          <p className="caption" style={{ marginTop: 4 }}>
            <span className="mono">{trace.name}</span> · {dateTime(trace.occurred_at)} · trace <span className="mono">{trace.trace_id}</span>
            {trace.place_id ? <> · place <span className="mono"><Sensitive value={trace.place_id} kind="id" privacy={p} /></span></> : null}
            {trace.service_release ? <> · release <span className="mono">{trace.service_release}</span></> : null}
            {trace.service_revision ? <> · revision <span className="mono">{trace.service_revision}</span></> : null}
          </p>
        </div>
        <TraceStatus status={trace.status} code={trace.status_code} />
      </section>

      <section className="grid grid-4 section">
        <div className="card stat enter" style={{ '--i': 1 } as CSSProperties}>
          <span className="stat-label">Duration</span>
          <span className="stat-value">{duration(trace.duration_ms)}</span>
          <span className="caption">{trace.cache === 'hit' && trace.complete_ms !== null ? `the reader had it after ${duration(trace.complete_ms)}` : `${num(trace.span_count)} spans`}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 2 } as CSSProperties}>
          <span className="stat-label">Cost</span>
          <span className="stat-value">{cost.length ? usd(totalCost, true) : '—'}</span>
          <span className="caption">{cost.length ? `${cost.length} paid calls` : trace.forgotten_at ? 'no longer linked to its paid calls' : 'no paid calls'}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 3 } as CSSProperties}>
          <span className="stat-label">Model</span>
          <span className="stat-value" style={{ fontSize: '1.25rem' }}>{trace.model ?? '—'}</span>
          <span className="caption">{trace.tier ? `${trace.tier} narration` : 'no generation'}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 4 } as CSSProperties}>
          <span className="stat-label">User</span>
          {trace.uid && trace.uid !== 'deleted' ? (
            <Link href={`/users/${encodeURIComponent(trace.uid)}`} prefetch={false} style={{ marginTop: 4 }}>
              <Person user={{ ...trace, uid: trace.uid, is_anonymous: trace.is_anonymous ?? true }} session={session} />
            </Link>
          ) : <span className="stat-value" style={{ fontSize: '1.25rem' }}>{nobodyLabel(trace)}</span>}
        </div>
      </section>

      <section className="card section enter" style={{ '--i': 5 } as CSSProperties}>
        <div className="card-head">
          <h2 className="title-3">Timeline</h2>
          <span className="footnote">{num(trace.span_count)} spans{failed.length ? ` · ${failed.length} failed` : ''} · open a row for its attributes</span>
        </div>
        {milestones.length ? (
          <div className="moments">
            <span className="caption">The reader got</span>
            {milestones.map(([label, ms]) => <span key={label}>{label} <strong className="strong num">{duration(ms)}</strong></span>)}
          </div>
        ) : null}
        <Waterfall
          total={trace.duration_ms}
          rows={spans.map((s) => ({
            id: s.span_id,
            label: s.name,
            caption: caption(s),
            depth: s.depth,
            start: s.start_offset_ms,
            duration: s.duration_ms,
            error: s.status === 'error',
            detail: <SpanDetail s={s} privacy={p} />,
          }))}
        />
        <div className="wf-legend" aria-hidden>
          <span><i style={{ background: 'var(--accent)' }} />Pipeline step</span>
          <span><i style={{ background: 'color-mix(in srgb, var(--accent) 45%, var(--surface))' }} />Inside a step</span>
          <span><i style={{ background: 'var(--bad)' }} />Failed</span>
        </div>
      </section>

      {cost.length ? (
        <section className="card section enter" style={{ '--i': 6 } as CSSProperties}>
          <div className="card-head"><h2 className="title-3">What this guide cost</h2><span className="footnote">usage_events with the same request id</span></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Call</th><th>Model</th><th className="r">Tokens / chars</th><th className="r">Cost</th></tr></thead>
              <tbody>
                {cost.map((c, i) => (
                  <tr key={i}>
                    <td>{operationLabel(c.operation)}</td>
                    <td>{c.model}</td>
                    <td className="r">{c.input_tokens || c.output_tokens ? `${num(c.input_tokens)} in / ${num(c.output_tokens)} out` : c.characters ? `${num(c.characters)} chars` : '—'}</td>
                    <td className="r" style={{ fontWeight: 600 }}>{usd(c.cost_usd, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </>
  );
}
