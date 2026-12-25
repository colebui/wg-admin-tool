import type { CSSProperties, ReactNode } from 'react';
import { requirePagePermission, type Session } from '@/lib/session';
import {
  ALERT_KINDS, ALERT_SETTINGS, alertDays, alertTotals, categoryLabel, clock, heatOf, hotPlaces, localEvents, occurs, shows, sureness, upcoming, weekdayName, weekdaysOf,
  type LocalEvent,
} from '@/lib/discover';
import { NOT_DEPLOYED, syncStatus, type Stream } from '@/lib/worldguide';
import { parseRange, rangeOptions, RANGES } from '@/lib/spend';
import { readable } from '@/lib/providers';
import { ago, date, num, pct } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { Segmented } from '@/components/Segmented';
import { StackedChart } from '@/components/StackedChart';
import { TrendingList, type TrendingRow } from '@/components/TrendingList';
import { EventList, type EventDayRows, type EventRow } from '@/components/EventList';
import { IconBell, IconCalendar, IconFlame } from '@/components/Icons';

export const metadata = { title: 'Discover' };

const VIEWS = {
  trending: { label: 'Trending', about: 'Places gaining traction, with the app’s hot meter as of the last time someone opened the area. Open one to see why, and when that was.' },
  events: { label: 'Events', about: 'What places do every week, one-off events, and what runs for a while, read from their own pages and local listings. Hide one and it’s gone from the app.' },
  alerts: { label: 'Alerts', about: 'Walk mode: notifications about good places nearby. Counted per day, never per person or place.' },
} as const;
type View = keyof typeof VIEWS;

const i = (n: number) => ({ '--i': n }) as CSSProperties;

/** Says whether there's nothing to show because of the backend, or because nothing has happened yet. */
async function Empty({ session, stream, icon, title, waiting }: { session: Session; stream: Stream; icon: ReactNode; title: string; waiting: string }) {
  const sync = (await session.cached('sync', syncStatus)).find((s) => s.stream === stream);
  return (
    <section className="card empty enter" style={i(1)}>
      {icon}
      <h2 className="title-3">{title}</h2>
      <p>{sync?.last_error === NOT_DEPLOYED ? 'The World Guide backend that is live now doesn’t have this yet. It fills in by itself after the next deploy and sync.' : waiting}</p>
    </section>
  );
}

const LOOKED_UP = 'World Guide looks an area up when someone opens it in the app. What it finds arrives here with the next sync.';
const change = (n: number) => `${n > 0 ? '+' : ''}${Math.round(n)}%`;
const hostOf = (url: string | null) => (url ? new URL(url).hostname.replace(/^www\./, '') : null);
const DAY = 86_400_000;

async function Trending({ session }: { session: Session }) {
  const places = await session.cached('hot', () => hotPlaces());
  if (!places.length) return <Empty session={session} stream="hot" icon={<IconFlame />} title="Nothing is trending yet" waiting={LOOKED_UP} />;
  const today = Date.parse(new Date().toISOString().slice(0, 10));
  let shown = 0;
  const rows = places.map((p): TrendingRow => {
    const heat = heatOf(p.score, p.level);
    return {
      id: p.id, rank: heat ? ++shown : null, name: p.name, city: p.city, category: p.category ? categoryLabel(p.category) : null,
      score: p.score, heat: heat && { label: heat.label, color: heat.color }, reasons: p.reasons,
      points: p.history.map((h) => ({ ago: Math.round((today - Date.parse(h.day)) / DAY), score: h.score })),
      source: p.source_url ? { label: p.source_name ?? hostOf(p.source_url)!, href: p.source_url } : null,
      facts: [
        ...(p.city ? [{ label: 'Where', value: p.city }] : []),
        ...(p.week_pct !== null ? [{ label: 'Wikipedia readers, this week', value: change(p.week_pct) }] : []),
        ...(p.month_pct !== null ? [{ label: 'Wikipedia readers, this month', value: change(p.month_pct) }] : []),
        // The readers are already above, with both numbers.
        ...p.signals.filter((s) => s.source !== 'wikipedia' || (p.week_pct ?? p.month_pct) === null).map((s) => ({ label: s.label, value: s.value })),
        ...(p.first_seen_at ? [{ label: 'On the list since', value: date(p.first_seen_at) }] : []),
        { label: 'Last scored', value: ago(p.computed_at) },
      ],
    };
  });
  return (
    <div className="enter" style={i(1)}>
      <TrendingList rows={rows} />
      <p className="list-footer">The meter runs from 0 to 100: Warming up from 40, Hot from 60, Red hot from 80. The lines cover the last 30 days.</p>
    </div>
  );
}

const dayName = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });

function eventRow(e: LocalEvent & { date: string }, show: LocalEvent[]): EventRow {
  const host = e.source_name ?? hostOf(e.source_url);
  const days = weekdaysOf(show);
  return {
    id: e.id, title: e.title, place: e.place_name, city: e.city, from: clock(e.recurrence.startTime), to: clock(e.recurrence.endTime),
    occurs: occurs(e, undefined, show),
    show: e.recurrence.kind === 'weekly' && days.length > 1 ? { day: weekdayName(e.recurrence.weekday), days: days.length } : null,
    category: e.category ? categoryLabel(e.category) : null, sure: sureness(e.confidence), source: host || e.source ? { label: host ?? e.source!, href: e.source_url } : null,
    checked: e.last_verified_at ? ago(e.last_verified_at) : null, hidden: e.hidden,
  };
}

async function Events({ session }: { session: Session }) {
  const events = await session.cached('events', localEvents);
  const days = upcoming(events);
  if (!days.length) return <Empty session={session} stream="events" icon={<IconCalendar />} title="No events yet" waiting={LOOKED_UP} />;
  const showOf = new Map(shows(events).flatMap((show) => show.map((e) => [e.id, show])));
  const rows = days.map((d): EventDayRows => ({
    key: d.day,
    title: { today: 'Today', tomorrow: 'Tomorrow', later: 'Later' }[d.day] ?? dayName(d.day, { weekday: 'long' }),
    // Today can be two dates at once, one on each side of the world.
    note: d.day === 'later' ? 'a week or more away' : [...new Set(d.events.map((e) => e.date))].map((day) => dayName(day, { month: 'long', day: 'numeric' })).join(' and '),
    rows: d.events.map((e) => eventRow(e, showOf.get(e.id)!)),
  }));
  return (
    <div className="enter" style={i(1)}>
      <EventList days={rows} canHide={session.can('events:write')} />
      <p className="list-footer">Times are local to the place. Confirmed: the place’s own page lists it and is up to date. Likely: another site does, or that page doesn’t say how old it is.</p>
    </div>
  );
}

const ENDED: Record<string, string> = { user: 'Turned off by hand', timer: 'Turned itself off' };

/** The range stands where the other views have their filters, so the view switch above it never moves. */
async function Alerts({ session, range }: { session: Session; range: keyof typeof RANGES }) {
  return (
    <>
      <div className="filters"><Segmented label="Date range" value={range} options={rangeOptions((k) => `/discover?show=alerts&range=${k}`)} /></div>
      <AlertFigures session={session} days={RANGES[range]} />
    </>
  );
}

async function AlertFigures({ session, days }: { session: Session; days: number }) {
  const rows = await session.cached(`alerts:${days}`, () => alertDays(days));
  const t = alertTotals(rows);
  if (!t.sessions && !t.sentTotal) return <Empty session={session} stream="alerts" icon={<IconBell />} title="Nobody has walked with it yet" waiting="Once someone turns on Walk mode in the app, its daily totals show up here." />;
  const settings = ALERT_SETTINGS.filter((s) => t.settings[s.key]);
  return (
    <>
      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}><span className="stat-label">Alerts sent</span><span className="stat-value">{num(t.sentTotal)}</span><span className="caption">{t.sessions ? `${(t.sentTotal / t.sessions).toFixed(1)} per walk` : 'no walks'}</span></div>
        <div className="card stat enter" style={i(2)}><span className="stat-label">Opened</span><span className="stat-value">{t.sentTotal ? pct(t.openedTotal / t.sentTotal, 0) : '—'}</span><span className="caption">{num(t.openedTotal)} taps</span></div>
        <div className="card stat enter" style={i(3)}><span className="stat-label">Walks</span><span className="stat-value">{num(t.sessions)}</span><span className="caption">{t.sessions ? `${Math.round(t.minutes / t.sessions)} minutes on average` : '—'}</span></div>
        <div className="card stat enter" style={i(4)}><span className="stat-label">Phones per day</span><span className="stat-value">{t.phonesPerDay.toFixed(1)}</span><span className="caption">on days someone walked</span></div>
      </section>

      <section className="grid grid-main section">
        <div className="card fill enter" style={i(5)}>
          <div className="card-head"><h2 className="title-3">Alerts per day</h2><span className="footnote">by what they were about</span></div>
          <StackedChart title="Alerts sent per day" unit="count" series={ALERT_KINDS} data={rows.map((r) => ({ day: r.day, ...r.sent }))} />
        </div>
        <div className="card enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">What gets opened</h2><span className="footnote">of alerts sent</span></div>
          <div className="hbars">
            {ALERT_KINDS.map((k) => {
              const sent = t.sent[k.key] ?? 0;
              const rate = sent ? (t.opened[k.key] ?? 0) / sent : 0;
              return (
                <div key={k.key}>
                  <div className="hbar-top"><span className="row" style={{ gap: 8 }}><i className="swatch" style={{ background: k.color }} /><strong className="strong">{k.label}</strong></span><span className="num strong">{sent ? pct(rate, 0) : '—'}</span></div>
                  <div className="hbar-track"><div className="hbar-fill" style={{ width: `${rate * 100}%`, background: k.color }} /></div>
                  <p className="caption" style={{ marginTop: 4 }}>{sent ? `${num(t.opened[k.key] ?? 0)} of ${num(sent)}` : 'None sent yet'}</p>
                </div>
              );
            })}
          </div>
          <p className="caption" style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
            {[...Object.entries(t.ended).map(([k, n]) => `${ENDED[k] ?? readable(k)}: ${num(n)}`), `Places muted: ${num(t.muted)}`].join(' · ')}
          </p>
        </div>
      </section>

      {settings.length ? (
        <section className="card section enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">What people choose</h2><span className="footnote">Walk mode settings, share of phones, counted once a day</span></div>
          <div className="picks">
            {settings.map((s) => {
              const counts = t.settings[s.key]!;
              const known = new Map<string, string>(s.options as readonly (readonly [string, string])[]);
              // "About what" allows several answers, so its shares are of all phones. The others add up to 100%.
              const whole = s.key === 'sources' ? t.phoneDays : Object.values(counts).reduce((a, n) => a + n, 0);
              const options = [...known.keys(), ...Object.keys(counts).filter((k) => !known.has(k))];
              return (
                <div key={s.key}>
                  <h3 className="headline" style={{ marginBottom: 8 }}>{s.label}</h3>
                  {options.map((o) => {
                    const share = whole ? (counts[o] ?? 0) / whole : 0;
                    return (
                      <div key={o} className="pick">
                        <span>{known.get(o) ?? readable(o)}</span><span className="num muted">{pct(share, 0)}</span>
                        <div className="hbar-track"><div className="hbar-fill" style={{ width: `${share * 100}%`, background: 'var(--accent)' }} /></div>
                      </div>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </>
  );
}

export default async function DiscoverPage({ searchParams }: { searchParams: Promise<{ show?: string; range?: string }> }) {
  const session = await requirePagePermission('discover:read', '/discover');
  const sp = await searchParams;
  const view: View = sp.show && Object.hasOwn(VIEWS, sp.show) ? (sp.show as View) : 'trending';
  return (
    <>
      <PageHead title="Discover" about={VIEWS[view].about}>
        <Segmented label="Show" value={view} options={(Object.keys(VIEWS) as View[]).map((v) => ({ value: v, label: VIEWS[v].label, href: v === 'trending' ? '/discover' : `/discover?show=${v}` }))} />
      </PageHead>
      {view === 'trending' ? <Trending session={session} /> : view === 'events' ? <Events session={session} /> : <Alerts session={session} range={parseRange(sp.range)} />}
    </>
  );
}
