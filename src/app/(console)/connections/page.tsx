import type { CSSProperties, ReactNode } from 'react';
import { requirePagePermission } from '@/lib/session';
import { connections, type ConnectionRow, type Health } from '@/lib/connections';
import { ago, duration, num, pct, usd } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { FastLink } from '@/components/FastLink';
import { IconBook, IconDatabase, IconKey, IconLink, IconMap, IconPlug, IconServer, IconShield, IconSparkles, IconWarning } from '@/components/Icons';

export const metadata = { title: 'Connections' };

const ICON: Record<string, ReactNode> = {
  'Databases and storage': <IconDatabase />, AI: <IconSparkles />, 'Maps and places': <IconMap />, 'Facts and photos': <IconBook />,
  'Sign-in and security': <IconShield />, 'Running it': <IconServer />, 'MCP connectors': <IconLink />,
};
const PRICE = { paid: 'Paid', free: 'Free', 'free tier': 'Free tier' } as const;

const i = (n: number) => ({ '--i': n }) as CSSProperties;

function Status({ h }: { h: Health }) {
  const line = (...facts: (string | null | undefined | false)[]) => facts.filter(Boolean).join(' · ');
  const totals = line(h.calls > 0 && `${num(h.calls)} calls`, h.p50 !== null && `typically ${duration(h.p50)}`, h.cost !== null && h.cost > 0 && usd(h.cost));
  const recent = line(h.note ?? (h.lastAt && `last used ${ago(h.lastAt)}`), h.recentErrors > 0 && `${num(h.recentErrors)} failed this week`);
  if (h.state === 'failing') {
    return (
      <div className="conn-health">
        <div className="row"><span className="badge bad"><IconWarning /> Failing</span></div>
        <p className="caption">{h.recent ? `${pct(h.recentErrors / h.recent, 0)} of this week’s ${num(h.recent)} calls failed` : h.note}</p>
      </div>
    );
  }
  const [word, dot] = { ok: ['Working', ''], idle: ['Not used in 30 days', ' idle'], unmeasured: ['Can’t be seen from here', ' idle'], off: ['Off', ' idle'] }[h.state] as [string, string];
  return (
    <div className="conn-health">
      <div className="row"><i className={`status-dot${dot}`} aria-hidden />{word}</div>
      {totals ? <p className="caption num">{totals}</p> : null}
      {recent ? <p className="caption num">{recent}</p> : null}
    </div>
  );
}

function Group({ title, about, rows, icon, n }: { title: string; about: string; rows: ConnectionRow[]; icon: ReactNode; n: number }) {
  return (
    <section className="group enter" style={i(n + 1)}>
      <h2 className="day-head">{title} <span>{about}</span></h2>
      <div className="list">
        {rows.map((c) => (
          <div key={c.id} id={c.id} className="conn">
            <span className={`tile${c.health.state === 'off' ? ' quiet' : ''}`}>{icon}</span>
            <div>
              <strong className="strong">{c.name}</strong>
              <p className="footnote">{c.usedFor}</p>
            </div>
            <div className="conn-tags">
              {c.calledBy.map((who) => <span key={who} className="badge">{who}</span>)}
              <span className={`badge ${c.price === 'paid' ? 'accent' : ''}`}>{PRICE[c.price]}</span>
              {c.key ? <span className="caption row" style={{ gap: 4, flexBasis: '100%' }}><IconKey width={12} height={12} /> <span className="mono" style={{ overflowWrap: 'anywhere' }}>{c.key}</span></span> : null}
            </div>
            <Status h={c.health} />
          </div>
        ))}
      </div>
    </section>
  );
}

export default async function ConnectionsPage() {
  const session = await requirePagePermission('connections:read', '/connections');
  const { groups, found } = await connections(session.cached);
  const all = [...groups.flatMap((g) => g.items), ...found];
  const measured = all.filter((c) => c.health.state === 'ok' || c.health.state === 'failing');
  const failing = all.filter((c) => c.health.state === 'failing');
  const cost = all.reduce((a, c) => a + (c.health.cost ?? 0), 0);
  // App Check is asked in the same step as Firebase Authentication, which already counts it.
  const calls = all.reduce((a, c) => a + (c.special === 'appCheck' ? 0 : c.health.calls), 0);

  return (
    <>
      <PageHead title="Connections" about="Every database, API and service behind World Guide: what it’s for, who calls it, and how it’s doing. Keys are named here, never shown." />

      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}><span className="stat-label">Connections</span><span className="stat-value">{all.length}</span><span className="caption">{all.filter((c) => c.price === 'paid').length} of them paid</span></div>
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">Working</span><span className="stat-value">{measured.length - failing.length}</span>
          {failing.length ? <span className="stat-delta bad"><IconWarning width={13} height={13} /> {failing.map((c) => c.name).join(', ')} failing</span> : <span className="caption">none failing, of {measured.length} seen from here</span>}
        </div>
        <div className="card stat enter" style={i(2)}><span className="stat-label">Calls, 30 days</span><span className="stat-value">{num(calls)}</span><span className="caption">that left a trace or a bill</span></div>
        <div className="card stat enter" style={i(2)}><span className="stat-label">Cost, 30 days</span><span className="stat-value">{usd(cost)}</span><FastLink href="/" className="caption accent">See it per day</FastLink></div>
      </section>

      <div style={{ marginTop: 28 }}>
        {found.length ? <Group title="Found" about="Called by the backend, but nobody has described it here yet." rows={found} icon={<IconPlug />} n={1} /> : null}
        {groups.map((g, n) => <Group key={g.title} title={g.title} about={g.about} rows={g.items} icon={ICON[g.title] ?? <IconPlug />} n={n + 1} />)}
      </div>

      <p className="list-footer" style={{ marginTop: 16 }}>
        Health covers the last 30 days and comes from the traces, paid calls and sync state in this database. A service turns red when more than one in ten of a week’s calls fail, and App Check when no request had it all week. What only the phone calls can’t be seen from here.
      </p>
    </>
  );
}
