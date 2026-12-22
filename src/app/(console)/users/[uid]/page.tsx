import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ViewTransition, type CSSProperties } from 'react';
import { requirePagePermission, auditAs } from '@/lib/session';
import { getAppUser, userTotals, dailySpend, byModel, recentEvents, appAuditFor, PROVIDER_LABEL, type Provider } from '@/lib/spend';
import { usd, num, numCompact, dateTime, date, ago, duration } from '@/lib/format';
import { userPerf, slowTraces } from '@/lib/traces';
import { TraceStatus } from '@/components/TraceStatus';
import { maskJson } from '@/lib/mask';
import { SpendChart } from '@/components/SpendChart';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { BudgetForm, ResetTrialButton, Locked } from '@/components/ActionForms';
import { IconBack } from '@/components/Icons';

export const metadata = { title: 'User' };

const SERIES_COLOR: Record<Provider, string> = { openai: 'var(--series-1)', elevenlabs: 'var(--series-2)', google: 'var(--series-3)', anthropic: 'var(--series-4)' };
const OP_LABEL: Record<string, string> = { place_content: 'Guide text', tts: 'Narration', place_details: 'Place lookup', itinerary_chat: 'Trip planner' };
const TRIAL_DAYS = 5;

export default async function UserDetail({ params }: { params: Promise<{ uid: string }> }) {
  const session = await requirePagePermission('appusers:read', '/users/[uid]');
  const uid = decodeURIComponent((await params).uid);
  const user = await getAppUser(uid);
  if (!user) notFound();
  // Opening an individual's record is a data access worth recording (who looked at whom, and whether unmasked).
  await auditAs(session, { action: 'appuser.view', targetType: 'app_user', targetId: uid, details: { masked: session.privacy } });

  const canTraces = session.can('traces:read');
  const [totals, daily, models, events, appAudit, perf, slow] = await Promise.all([
    userTotals(uid), dailySpend(30, uid), byModel(90, uid), recentEvents(uid, 40), appAuditFor(uid),
    canTraces ? userPerf(uid, 30) : Promise.resolve(null), canTraces ? slowTraces(30, { uid, limit: 4 }) : Promise.resolve([]),
  ]);
  const p = session.privacy;
  const shownName = user.auth_deleted && !user.display_name ? 'Deleted account' : user.is_anonymous ? 'Guest user' : null;
  const budgetPct = user.monthly_budget_usd ? totals.month / user.monthly_budget_usd : null;
  const maxModel = Math.max(...models.map((m) => m.cost), 0.0001);
  const canWrite = session.can('appusers:write');

  return (
    <>
      <Link href="/users" className="btn plain enter" style={{ marginLeft: -8, marginBottom: 8 }}><IconBack width={14} height={14} /> App users</Link>

      <section className="card enter" style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
        <ViewTransition name={`avatar-${uid}`}>
          <Avatar id={uid} name={p ? session.mask(user.display_name, 'name') : user.display_name} size="lg" anonymous={user.is_anonymous || !user.display_name} />
        </ViewTransition>
        <div style={{ flex: 1, minWidth: 220 }}>
          <h1 className="title-2">{shownName ?? <Sensitive value={user.display_name} kind="name" privacy={p} />}</h1>
          <p className="subhead"><Sensitive value={user.email} kind="email" privacy={p} fallback="No email (anonymous sign-in)" /></p>
          <p className="caption" style={{ marginTop: 4 }}>
            uid <span className="mono"><Sensitive value={uid} kind="id" privacy={p} /></span> · joined {date(user.created_at)} · last sign-in {ago(user.last_sign_in_at)}
            {user.providers.length ? ` · ${user.providers.join(', ')}` : ''}
          </p>
        </div>
        <div className="row wrap">
          {user.plan === 'subscriber' ? <span className="badge sub">World Guide Plus</span> : <span className="badge">Free plan</span>}
          {user.auth_deleted ? <span className="badge bad">Account deleted</span> : null}
        </div>
      </section>

      <section className="grid grid-4" style={{ marginTop: 16 }}>
        <div className="card stat enter" style={{ '--i': 1 } as CSSProperties}><span className="stat-label">This month</span><span className="stat-value">{usd(totals.month)}</span>
          {budgetPct !== null ? <span className="caption">of {usd(user.monthly_budget_usd!)} budget</span> : <span className="caption">No budget set</span>}</div>
        <div className="card stat enter" style={{ '--i': 2 } as CSSProperties}><span className="stat-label">Lifetime</span><span className="stat-value">{usd(totals.lifetime)}</span><span className="caption">since {date(totals.first_at)}</span></div>
        <div className="card stat enter" style={{ '--i': 3 } as CSSProperties}><span className="stat-label">Guides generated</span><span className="stat-value">{num(totals.guides)}</span><span className="caption">last {ago(totals.last_at)}</span></div>
        <div className="card stat enter" style={{ '--i': 4 } as CSSProperties}><span className="stat-label">Avg per guide</span><span className="stat-value">{usd(totals.guides ? totals.lifetime / totals.guides : 0, true)}</span><span className="caption">all providers</span></div>
      </section>

      <section className="grid grid-main" style={{ marginTop: 16 }}>
        <div className="stack">
          <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
            <div className="card-head"><h2 className="title-3">Daily spend</h2><span className="footnote">last 30 days</span></div>
            <SpendChart data={daily} />
          </div>
          <div className="card enter" style={{ '--i': 6 } as CSSProperties}>
            <div className="card-head"><h2 className="title-3">Where it goes</h2><span className="footnote">last 90 days, per model</span></div>
            <div className="hbars">
              {models.map((m, i) => (
                <div key={`${m.model}-${m.operation}`}>
                  <div className="hbar-top">
                    <span className="row" style={{ gap: 8 }}><i className="swatch" style={{ background: SERIES_COLOR[m.provider] }} /><strong style={{ fontWeight: 600 }}>{m.model}</strong><span className="footnote">{OP_LABEL[m.operation] ?? m.operation}</span></span>
                    <span className="num" style={{ fontWeight: 600 }}>{usd(m.cost)}</span>
                  </div>
                  <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(m.cost / maxModel) * 100}%`, background: SERIES_COLOR[m.provider], '--i': i } as CSSProperties} /></div>
                  <div className="caption num" style={{ marginTop: 4 }}>
                    {num(m.calls)} calls · {m.operation === 'place_content' || m.operation === 'itinerary_chat' ? `${num(m.input_tokens)} input + ${num(m.output_tokens)} output tokens` : m.operation === 'tts' ? `${num(m.characters)} characters` : `${num(m.requests)} requests`} · {PROVIDER_LABEL[m.provider]}
                  </div>
                </div>
              ))}
              {models.length === 0 ? <p className="footnote">No usage yet.</p> : null}
            </div>
          </div>
        </div>

        <div className="stack">
          <div className="card enter" style={{ '--i': 5 } as CSSProperties}>
            <h2 className="title-3" style={{ marginBottom: 12 }}>Budget</h2>
            {budgetPct !== null ? (
              <div style={{ marginBottom: 14 }}>
                <div className={`meter ${budgetPct >= 1 ? 'bad' : budgetPct >= 0.8 ? 'warn' : ''}`}><span style={{ width: `${Math.min(100, budgetPct * 100)}%` }} /></div>
                <p className="caption" style={{ marginTop: 6 }}>{Math.round(budgetPct * 100)}% of the monthly budget used</p>
              </div>
            ) : null}
            {canWrite ? <BudgetForm uid={uid} current={user.monthly_budget_usd} /> : <Locked text="Editors can set a monthly budget alert." />}
          </div>
          <div className="card enter" style={{ '--i': 6 } as CSSProperties}>
            <h2 className="title-3" style={{ marginBottom: 12 }}>Free trial</h2>
            {user.plan === 'subscriber' ? (
              <p className="footnote">Subscribers don’t use the free trial.</p>
            ) : (
              <>
                <div className="meter" style={{ marginBottom: 6 }}><span style={{ width: `${(Math.min(TRIAL_DAYS, user.used_days.length) / TRIAL_DAYS) * 100}%` }} /></div>
                <p className="caption" style={{ marginBottom: 12 }}>{user.used_days.length} of {TRIAL_DAYS} active days used</p>
                {canWrite ? <ResetTrialButton uid={uid} usedDays={user.used_days.length} /> : <Locked text="Editors can reset a user’s free trial." />}
              </>
            )}
          </div>
          {perf && perf.requests ? (
            <div className="card enter" style={{ '--i': 7 } as CSSProperties}>
              <div className="card-head" style={{ marginBottom: 10 }}><h2 className="title-3">Speed</h2><span className="footnote">last 30 days</span></div>
              <p className="caption" style={{ marginBottom: 12 }}>
                New guides: median {duration(perf.p50)}, p95 {duration(perf.p95)} · {num(perf.requests)} requests{perf.errors ? `, ${num(perf.errors)} failed` : ''}
              </p>
              <div className="stack" style={{ gap: 10 }}>
                {slow.map((t) => (
                  <Link key={t.trace_id} href={`/performance/${t.trace_id}`} className="row" style={{ justifyContent: 'space-between' }}>
                    <span style={{ minWidth: 0 }}>
                      <strong style={{ fontWeight: 600 }}>{duration(t.duration_ms)}</strong>{' '}
                      <span className="caption">{t.cache === 'hit' ? 'cached' : 'new guide'} · {ago(t.occurred_at)}</span>
                    </span>
                    <TraceStatus status={t.status} code={t.status_code} />
                  </Link>
                ))}
              </div>
            </div>
          ) : null}
          <div className="card enter" style={{ '--i': 7 } as CSSProperties}>
            <h2 className="title-3" style={{ marginBottom: 12 }}>App activity</h2>
            {appAudit.length === 0 ? <p className="footnote">No account events.</p> : (
              <div className="stack" style={{ gap: 12 }}>
                {appAudit.map((e) => (
                  <div key={e.id}>
                    <div className="row" style={{ justifyContent: 'space-between' }}><strong style={{ fontWeight: 600 }}>{e.action}</strong><span className="caption">{ago(e.occurred_at)}</span></div>
                    <p className="caption">by {e.actor_type}{e.actor_email ? <> (<Sensitive value={e.actor_email} kind="email" privacy={p} />)</> : null} via {e.source} · <span className="mono" style={{ overflowWrap: 'anywhere' }}>{JSON.stringify(maskJson(e.details, p))}</span></p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="card enter" style={{ marginTop: 16, '--i': 8 } as CSSProperties}>
        <div className="card-head"><h2 className="title-3">Recent calls</h2><span className="footnote">every paid API call, newest first</span></div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Time</th><th>Call</th><th>Model</th><th className="r">Input tok</th><th className="r">Cached</th><th className="r">Output tok</th><th className="r">Chars</th><th className="r">Cost</th></tr></thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="muted num" style={{ whiteSpace: 'nowrap' }}>{dateTime(e.occurred_at)}</td>
                  <td>{OP_LABEL[e.operation] ?? e.operation}{e.tier === 'premium' ? <> <span className="badge sub">Premium</span></> : null}</td>
                  <td><span className="row" style={{ gap: 6 }}><i className="swatch" style={{ background: SERIES_COLOR[e.provider] }} />{e.model}</span></td>
                  <td className="r">{e.input_tokens ? num(e.input_tokens) : '—'}</td>
                  <td className="r muted">{e.cached_input_tokens ? num(e.cached_input_tokens) : '—'}</td>
                  <td className="r">{e.output_tokens ? num(e.output_tokens) : '—'}</td>
                  <td className="r">{e.characters ? numCompact(e.characters) : '—'}</td>
                  <td className="r" style={{ fontWeight: 600 }}>{usd(e.cost_usd, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {events.length === 0 ? <div className="empty">No calls yet.</div> : null}
      </section>
    </>
  );
}
