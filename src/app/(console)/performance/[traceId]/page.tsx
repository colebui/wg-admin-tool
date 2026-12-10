import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { CSSProperties, ReactNode } from 'react';
import { requirePagePermission, auditAs } from '@/lib/session';
import { getTrace, traceSpans, traceCost, spanLabel, type SpanRow } from '@/lib/traces';
import { duration, dateTime, num, numCompact, usd } from '@/lib/format';
import { maskJson, maskPlacePath } from '@/lib/mask';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { Waterfall } from '@/components/Waterfall';
import { TraceStatus } from '@/components/TraceStatus';
import { IconBack } from '@/components/Icons';

export const metadata = { title: 'Trace' };

const OP_LABEL: Record<string, string> = { place_content: 'Guide text', tts: 'Narration', place_details: 'Place lookup', itinerary_chat: 'Trip planner' };

/** A short, human caption for a span: tokens for GenAI, status for HTTP, cache result for lookups. */
function caption(s: SpanRow): string | undefined {
  const a = s.attributes;
  if (typeof a['gen_ai.usage.output_tokens'] === 'number') {
    return `${numCompact(Number(a['gen_ai.usage.input_tokens'] ?? 0))} in / ${numCompact(Number(a['gen_ai.usage.output_tokens']))} out tokens`;
  }
  if (typeof a['wg.tts.characters'] === 'number' && s.depth === 1) return `${numCompact(Number(a['wg.tts.characters']))} chars`;
  if (a['wg.cache']) return String(a['wg.cache']);
  if (a['wg.rejected']) return String(a['wg.rejected']);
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
          <dl className="kv">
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
  // A trace ties a person to a place and a time, so opening one is recorded like opening a user.
  await auditAs(session, { action: 'trace.view', targetType: 'trace', targetId: id, details: { uid: trace.uid, masked: session.privacy } });

  const [spans, cost] = await Promise.all([traceSpans(id), trace.request_id ? traceCost(trace.request_id) : Promise.resolve([])]);
  const p = session.privacy;
  const llm = spans.find((s) => s.step === 'llm' && s.status !== 'error');
  const ttfc = llm?.attributes['gen_ai.response.time_to_first_chunk'];
  const failed = spans.filter((s) => s.status === 'error' && s.depth > 0);
  const totalCost = cost.reduce((a, c) => a + c.cost_usd, 0);

  return (
    <>
      <Link href="/performance" className="btn plain enter" style={{ marginLeft: -8, marginBottom: 8 }}><IconBack width={14} height={14} /> Performance</Link>

      <section className="card enter" style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 240 }}>
          <h1 className="title-2">
            {trace.route === '/itineraryChat' ? 'Trip planner reply' : trace.route === '/streamPlaceContent' ? 'Streamed guide' : 'Guide request'}{' '}
            {trace.cache === 'hit' ? <span className="badge">Cached</span> : trace.cache === 'miss' ? <span className="badge sub">New guide</span> : null}
          </h1>
          <p className="caption" style={{ marginTop: 4 }}>
            <span className="mono">{trace.name}</span> · {dateTime(trace.occurred_at)} · trace <span className="mono">{trace.trace_id}</span>
            {trace.place_id ? <> · place <span className="mono"><Sensitive value={trace.place_id} kind="id" privacy={p} /></span></> : null}
            {trace.service_revision ? <> · revision <span className="mono">{trace.service_revision}</span></> : null}
          </p>
        </div>
        <TraceStatus status={trace.status} code={trace.status_code} />
      </section>

      <section className="grid grid-4" style={{ marginTop: 16 }}>
        <div className="card stat enter" style={{ '--i': 1 } as CSSProperties}>
          <span className="stat-label">Duration</span>
          <span className="stat-value">{duration(trace.duration_ms)}</span>
          <span className="caption">{typeof ttfc === 'number' ? `first words after ${duration(ttfc * 1000)}` : `${num(trace.span_count)} spans`}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 2 } as CSSProperties}>
          <span className="stat-label">Cost</span>
          <span className="stat-value">{cost.length ? usd(totalCost, true) : '—'}</span>
          <span className="caption">{cost.length ? `${cost.length} paid calls` : 'no paid calls'}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 3 } as CSSProperties}>
          <span className="stat-label">Model</span>
          <span className="stat-value" style={{ fontSize: '1.25rem' }}>{trace.model ?? '—'}</span>
          <span className="caption">{trace.tier ? `${trace.tier} narration` : 'no generation'}</span>
        </div>
        <div className="card stat enter" style={{ '--i': 4 } as CSSProperties}>
          <span className="stat-label">User</span>
          {trace.uid && trace.uid !== 'deleted' ? (
            <Link href={`/users/${encodeURIComponent(trace.uid)}`} className="row" style={{ gap: 10, marginTop: 4 }}>
              <Avatar id={trace.uid} name={p ? session.mask(trace.display_name, 'name') : trace.display_name} anonymous={trace.is_anonymous ?? true} />
              <span style={{ minWidth: 0 }}>
                <span style={{ display: 'block', fontWeight: 600 }}>{trace.is_anonymous || !trace.display_name ? 'Guest user' : <Sensitive value={trace.display_name} kind="name" privacy={p} />}</span>
                <span className="caption"><Sensitive value={trace.email ?? trace.uid} kind={trace.email ? 'email' : 'id'} privacy={p} /></span>
              </span>
            </Link>
          ) : <span className="stat-value" style={{ fontSize: '1.25rem' }}>{trace.uid === 'deleted' ? 'Deleted' : 'Not signed in'}</span>}
        </div>
      </section>

      <section className="card enter" style={{ marginTop: 16, '--i': 5 } as CSSProperties}>
        <div className="card-head">
          <h2 className="title-3">Timeline</h2>
          <span className="footnote">{num(trace.span_count)} spans{failed.length ? ` · ${failed.length} failed` : ''} · open a row for its attributes</span>
        </div>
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
        <section className="card enter" style={{ marginTop: 16, '--i': 6 } as CSSProperties}>
          <div className="card-head"><h2 className="title-3">What this guide cost</h2><span className="footnote">usage_events with the same request id</span></div>
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Call</th><th>Model</th><th className="r">Tokens / chars</th><th className="r">Cost</th></tr></thead>
              <tbody>
                {cost.map((c, i) => (
                  <tr key={i}>
                    <td>{OP_LABEL[c.operation] ?? c.operation}</td>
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
