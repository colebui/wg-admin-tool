import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { requirePagePermission } from '@/lib/session';
import { parseRange, rangeOptions, RANGES } from '@/lib/spend';
import {
  funnelsPage, hasJourneys, hasStopped, howLongTheyStay, median, mostCommon, QUIET_DAYS,
  type Funnel, type Person, type StepCount, type ThingCount, type TrialStage, type Who,
} from '@/lib/funnels';
import { AREAS, areaOf, detailLabel, screenLabel, stepLabel, STEPS, type Area } from '@/lib/journey-steps';
import { NOT_DEPLOYED, syncStatus } from '@/lib/worldguide';
import { date, num, pct, timeSpan } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { Segmented } from '@/components/Segmented';
import { CountUp } from '@/components/CountUp';
import { FastLink } from '@/components/FastLink';
import { FunnelStage } from '@/components/Funnel';
import {
  IconBell, IconBook, IconCheck, IconChevron, IconCompass, IconFunnel, IconGear, IconHeart, IconInfo, IconMap, IconPerson, IconPin, IconSearch, IconSparkles, IconStack, IconSun, IconWave,
} from '@/components/Icons';

export const metadata = { title: 'Funnels' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;
const share = (n: number, of: number) => (of ? pct(n / of, 0) : '—');
/** "1 person", "24 people". */
const persons = (n: number) => `${num(n)} ${n === 1 ? 'person' : 'people'}`;
const visitor = (id: string) => `Visitor ${id.slice(0, 4).toUpperCase()}`;

function Stat({ label, value, n, children }: { label: string; value: ReactNode; n: number; children: ReactNode }) {
  return (
    <div className="card stat enter" style={i(n)}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      <span className="caption num">{children}</span>
    </div>
  );
}

/** The stage where most people were lost, in a sentence. */
function biggestLoss(stages: TrialStage[]): string {
  const worst = stages.reduce((a, b) => (b.stopped > a.stopped ? b : a));
  const all = stages.reduce((sum, s) => sum + s.stopped, 0);
  if (!all) return 'Nobody has stopped yet, as far as anyone can tell.';
  return `${persons(all)} stopped along the way. The biggest loss is after “${worst.label}”: ${persons(worst.stopped)}.`;
}

/** How long after the step before. */
const later = (seconds: number | null) => (seconds !== null && seconds < 1 ? 'right away' : `${timeSpan(seconds)} later`);

function Trial({ stages }: { stages: TrialStage[] }) {
  const of = stages[0]!.people;
  return (
    <div className="card enter" style={i(5)}>
      <div className="card-head">
        <h2 className="title-3">Through the free trial</h2>
        <span className="footnote">in this order</span>
      </div>
      <p className="subhead" style={{ marginBottom: 16 }}>{biggestLoss(stages)}</p>
      <ol className="hbars funnel">
        {stages.map((s, k) => {
          const notes = [
            k && s.after !== null ? later(s.after) : null,
            s.stopped ? `${num(s.stopped)} stopped here` : null,
            s.subscribed ? `${num(s.subscribed)} subscribed already` : null,
            s.open ? `${num(s.open)} may still go on` : null,
          ].filter(Boolean);
          return <FunnelStage key={s.label} label={s.label} people={s.people} before={stages[Math.max(0, k - 1)]!.people} of={of} tall>{notes.join(' · ')}</FunnelStage>;
        })}
      </ol>
      <p className="caption" style={{ marginTop: 16 }}>
        Times are the median. Someone has stopped when they haven’t had the app open for {QUIET_DAYS} days. A free day begins with a guide or an answer from the planner.
      </p>
    </div>
  );
}

function Bars({ rows, of }: { rows: { key: string; label: string; people: number; note?: string }[]; of: number }) {
  const most = Math.max(1, ...rows.map((r) => r.people));
  return (
    <div className="hbars" style={{ gap: 11 }}>
      {rows.map((r) => (
        <div key={r.key}>
          <div className="hbar-top" style={{ marginBottom: 5 }}>
            <span>{r.label}</span>
            <span className="num" style={{ whiteSpace: 'nowrap' }}><strong className="strong">{num(r.people)}</strong> <span className="muted">{share(r.people, of)}</span></span>
          </div>
          <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(r.people / most) * 100}%`, background: 'var(--accent)' }} /></div>
        </div>
      ))}
    </div>
  );
}

const lastThing = (p: Person) => (p.lastStep ? `${stepLabel(p.lastStep)}${p.lastDetail ? ` (${detailLabel(p.lastStep, p.lastDetail)})` : ''}` : 'Opened the app');

function Stops({ people }: { people: Person[] }) {
  const gone = people.filter((p) => hasStopped(p));
  return (
    <div className="card enter" style={i(6)}>
      <div className="card-head">
        <h2 className="title-3">Where they stopped</h2>
        <span className="footnote num">{persons(gone.length)}</span>
      </div>
      {gone.length ? (
        <>
          <h3 className="footnote" style={{ marginBottom: 10 }}>The last screen they looked at</h3>
          <Bars of={gone.length} rows={mostCommon(gone.map((p) => screenLabel(p.lastScreen)), 5).map((r) => ({ key: r.value, label: r.value, people: r.people }))} />
          <h3 className="footnote" style={{ margin: '22px 0 10px' }}>The last thing they did</h3>
          <Bars of={gone.length} rows={mostCommon(gone.map((p) => stepLabel(p.lastStep ?? 'app.opened')), 6).map((r) => ({ key: r.value, label: r.value, people: r.people }))} />
        </>
      ) : <p className="footnote">Nobody has been away for {QUIET_DAYS} days yet.</p>}
    </div>
  );
}

function Stay({ people }: { people: Person[] }) {
  const rows = howLongTheyStay(people);
  return (
    <div className="card enter" style={i(6)}>
      <div className="card-head">
        <h2 className="title-3">How long they stay</h2>
        <span className="footnote">still used it after</span>
      </div>
      {rows.length ? (
        <div className="hbars" style={{ gap: 11 }}>
          {rows.map((r) => (
            <div key={r.day}>
              <div className="hbar-top" style={{ marginBottom: 5 }}>
                <span>{r.day === 1 ? '1 day' : `${r.day} days`}</span>
                <span className="num"><strong className="strong">{share(r.stayed, r.of)}</strong> <span className="muted">{num(r.stayed)} of {num(r.of)}</span></span>
              </div>
              <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(r.stayed / r.of) * 100}%`, background: 'var(--accent)' }} /></div>
            </div>
          ))}
        </div>
      ) : <p className="footnote">Everyone here began today.</p>}
    </div>
  );
}

/** A share of fewer than this says nothing. */
const ENOUGH = 5;

function Things({ things, people }: { things: ThingCount[]; people: Person[] }) {
  const back = people.filter((p) => p.days > 0).length;
  return (
    <section className="card section enter" style={i(6)}>
      <div className="card-head">
        <h2 className="title-3">What people try, and when</h2>
        <span className="footnote">in the order they get to it</span>
      </div>
      <ol className="hbars columns funnel">
        {things.map((t) => (
          <FunnelStage key={t.label} label={t.label} people={t.people} before={0} of={people.length}>
            {t.people ? `after ${timeSpan(t.at)}` : 'nobody yet'}
            {t.firstDay >= ENOUGH ? ` · ${share(t.cameBack, t.firstDay)} came back` : ''}
          </FunnelStage>
        ))}
      </ol>
      <p className="caption" style={{ marginTop: 16 }}>
        Counted from the first tap in the app, as the median of those who did it. “Came back” is how many of those who did it on their first day used the app on another day too. Of everyone here it’s {share(back, people.length)}.
      </p>
    </section>
  );
}

function FunnelCard({ funnel, all }: { funnel: Funnel; all: number }) {
  const of = funnel.stages[0]!.people;
  return (
    <div className="card enter" style={i(6)}>
      <div className="card-head">
        <h3 className="title-3">{funnel.label}</h3>
        {of ? <span className="footnote num">{share(funnel.stages.at(-1)!.people, of)} got to the end</span> : null}
      </div>
      {of ? (
        <ol className="hbars funnel" style={{ gap: 11 }}>
          {funnel.stages.map((s, k) => (
            <FunnelStage key={s.label} label={s.label} people={s.people} before={funnel.stages[Math.max(0, k - 1)]!.people} of={of}>
              {!s.people ? 'nobody yet' : k ? later(s.after) : `${share(s.people, all)} of all, after ${timeSpan(s.at)}`}
            </FunnelStage>
          ))}
        </ol>
      ) : <p className="footnote">Nobody has begun this in that time.</p>}
    </div>
  );
}

const AREA_ICON: Record<Area, ReactNode> = {
  setup: <IconCheck />, map: <IconMap />, place: <IconBook />, listen: <IconWave />, search: <IconSearch />, saved: <IconHeart />, discover: <IconCompass />, route: <IconPin />,
  plan: <IconSparkles />, walk: <IconBell />, account: <IconPerson />, plus: <IconSun />, settings: <IconGear />, app: <IconStack />, other: <IconInfo />,
};

/** Every step of one part of the app: who took it, how often, when first, and which ones nobody took. */
function AreaSteps({ area, label, steps }: { area: Area; label: string; steps: StepCount[] }) {
  const known = STEPS.filter((s) => areaOf(s) === area);
  const unused = known.filter((s) => !steps.some((x) => x.step === s));
  if (!steps.length && !unused.length) return null;
  return (
    <details className="admin-row">
      <summary className="list-row indent">
        <span className="tile">{AREA_ICON[area]}</span>
        <span className="list-main">
          <strong>{label}</strong>
          <span className="footnote">{steps.length ? `Most often: ${steps.slice(0, 2).map((s) => stepLabel(s.step)).join(', ')}` : 'Nobody has done any of it'}</span>
        </span>
        <span className="list-value num">{num(steps.length)} of {num(steps.length + unused.length)}<span className="hide-phone"> used</span></span>
        <IconChevron className="chev disclosure" />
      </summary>
      <div>
        {steps.length ? (
          <table className="table">
            <thead><tr><th>Step</th><th className="r">People</th><th className="r hide-phone">Times</th><th className="r">First after</th></tr></thead>
            <tbody>
              {steps.map((s) => (
                <tr key={s.step}>
                  <td>
                    {stepLabel(s.step)}
                    {s.details.length ? <span className="caption num" style={{ display: 'block' }}>{s.details.slice(0, 6).map((d) => `${detailLabel(s.step, d.detail)} ${num(d.people)}`).join(' · ')}{s.details.length > 6 ? ' · …' : ''}</span> : null}
                  </td>
                  <td className="r strong">{num(s.people)}</td>
                  <td className="r hide-phone">{num(s.times)}</td>
                  <td className="r" style={{ whiteSpace: 'nowrap' }}>{timeSpan(s.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {unused.length ? <p className="caption" style={{ padding: '10px 20px 16px' }}>Nobody did this in that time: {unused.map(stepLabel).join(' · ')}</p> : null}
      </div>
    </details>
  );
}

/** Rows on the page from the start. The rest is one click away. */
const FIRST = 8;
const MOST = 60;

/** What shows that someone isn't on a first trial. */
const BEFORE: Record<string, string> = { update: 'Used it before', back: 'Installed it again', signed_out: 'Signed out before', account: 'Had an account', days: 'Had used free days' };

function VisitorRow({ person: p, stage }: { person: Person; stage: string | undefined }) {
  return (
    <Link href={`/funnels/${p.id}`} prefetch={false} className="mini-row visitor-row">
      <span className="list-main">
        <strong>{visitor(p.id)}</strong>
        <span className="footnote num">Since {date(p.startedOn)} · {num(p.visits)} {p.visits === 1 ? 'visit' : 'visits'}{p.days ? ` in ${num(p.days + 1)} days` : ''} · {num(p.steps)} steps</span>
      </span>
      <span className="visitor-far">
        <span className="badge">{BEFORE[p.began] ?? stage ?? 'Just began'}</span>
        <span className="caption">Last: {lastThing(p)}</span>
      </span>
      <IconChevron className="chev" />
    </Link>
  );
}

const ABOUT: Record<Who, string> = {
  new: 'How far new people get in their free days, where they stop and how long it takes them. The app counts by a random number, so it doesn’t say who they are.',
  before: 'What people do who had the app or an account before, such as testers who updated it. For them it isn’t the start of a trial, so they don’t count among the new people.',
};

export default async function FunnelsPage({ searchParams }: { searchParams: Promise<{ range?: string; who?: string }> }) {
  const session = await requirePagePermission('appusers:read', '/funnels');
  const sp = await searchParams;
  const range = parseRange(sp.range);
  const days = RANGES[range];
  const who: Who = sp.who === 'before' ? 'before' : 'new';
  const href = (to: { range?: string; who?: Who }) => {
    const [r, w] = [to.range ?? range, to.who ?? who];
    return `/funnels?range=${r}${w === 'before' ? '&who=before' : ''}`;
  };

  if (!(await session.cached('has-journeys', hasJourneys))) {
    const sync = (await session.cached('sync', syncStatus)).find((s) => s.stream === 'journeys');
    return (
      <>
        <PageHead title="Funnels" about={ABOUT.new} />
        <section className="card enter empty" style={i(1)}>
          <IconFunnel />
          <h2 className="title-3">No steps yet</h2>
          <p>
            {sync?.last_error === NOT_DEPLOYED
              ? 'The backend that is live now doesn’t take the steps in yet. It does so from its next deploy on, and the app sends them from version 2.3 on.'
              : 'The app sends what people do in it from version 2.3 on. It shows here after the sync that follows.'}
          </p>
        </section>
      </>
    );
  }

  const { people, others, trial, funnels, reached, things, steps } = await session.cached(`funnels:${who}:${days}`, () => funnelsPage(days, who));
  const guided = people.filter((p) => p.gotGuide).length;
  const back = people.filter((p) => p.days > 0).length;
  const first = median(people.map((p) => p.firstVisit));
  const rows = people.slice(0, MOST).map((p) => <VisitorRow key={p.id} person={p} stage={reached[p.id] ? trial[reached[p.id]! - 1]!.label : undefined} />);

  return (
    <>
      <PageHead title="Funnels" about={ABOUT[who]}>
        <div className="row wrap">
          <Segmented label="Whose steps" value={who} options={[{ value: 'new', label: 'New people', href: href({ who: 'new' }) }, { value: 'before', label: 'Had it before', href: href({ who: 'before' }) }]} />
          <Segmented label="Date range" value={range} options={rangeOptions((k) => href({ range: k }))} />
        </div>
      </PageHead>

      <section className="grid grid-4" aria-label="Key figures">
        <Stat n={1} label={who === 'new' ? 'New people' : 'Had it before'} value={<CountUp value={people.length} />}>
          {who === 'before' ? `and ${num(others)} new in that time` : others ? `${num(others)} more had the app or an account before, and don’t count here` : 'who opened the app for the first time'}
        </Stat>
        <Stat n={2} label="Got a guide" value={share(guided, people.length)}>{num(guided)} of {num(people.length)}</Stat>
        <Stat n={3} label="Came back on another day" value={share(back, people.length)}>{num(back)} of {num(people.length)}</Stat>
        <Stat n={4} label="First visit, median" value={timeSpan(first)}>from the first tap to the last</Stat>
      </section>

      {people.length ? (
        <>
          {who === 'new' ? (
            <section className="grid grid-main section">
              <Trial stages={trial} />
              <div className="stack"><Stops people={people} /><Stay people={people} /></div>
            </section>
          ) : null}

          <Things things={things} people={people} />

          <section className="group" style={{ marginTop: 28 }}>
            <h2 className="section-label">Every part of the app, step by step</h2>
            <div className="funnel-cards">{funnels.map((f) => <FunnelCard key={f.id} funnel={f} all={people.length} />)}</div>
          </section>

          <section className="group" style={{ marginTop: 12 }}>
            <h2 className="section-label">Every button and screen</h2>
            <div className="list">
              {AREAS.map((a) => <AreaSteps key={a.id} area={a.id} label={a.label} steps={steps.filter((s) => areaOf(s.step) === a.id)} />)}
            </div>
          </section>

          <section className="card section enter" style={{ ...i(6), marginTop: 28 }}>
            <div className="card-head">
              <h2 className="title-3">One by one</h2>
              <span className="footnote num">{people.length > MOST ? `the latest ${num(MOST)}` : 'the latest first'}</span>
            </div>
            {rows.slice(0, FIRST)}
            {rows.length > FIRST ? (
              <details className="show-more">
                <summary className="btn">Show {num(rows.length - FIRST)} more</summary>
                {rows.slice(FIRST)}
              </details>
            ) : null}
          </section>
        </>
      ) : (
        <section className="card section enter empty" style={i(5)}>
          <IconFunnel />
          <h2 className="title-3">Nobody {who === 'new' ? 'new' : 'else'} in {days} days</h2>
          {who === 'new' && others
            ? <><p>{persons(others)} used it who had the app or an account before.</p><FastLink href={href({ who: 'before' })} className="btn">See what they did</FastLink></>
            : <p>Pick a longer time above.</p>}
        </section>
      )}
    </>
  );
}
