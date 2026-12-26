import type { CSSProperties, ReactNode } from 'react';
import { requirePagePermission } from '@/lib/session';
import { byCity, manualGuides, totals, type GuideBatch, type ManualGuides } from '@/lib/guides';
import { readable } from '@/lib/providers';
import { ago, date, dateTime, duration, num, pct, usd } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { CountUp } from '@/components/CountUp';
import { IconChevron, IconClock, IconPencil, IconStack } from '@/components/Icons';

export const metadata = { title: 'Manual guides' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;
const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return <div><p className="caption">{label}</p><strong className="strong">{children}</strong></div>;
}

function Row({ icon, name, about, cost, children }: { icon: ReactNode; name: string; about: string; cost: number; children: ReactNode }) {
  return (
    <details className="admin-row">
      <summary className="list-row indent">
        <span className="tile">{icon}</span>
        <span className="list-main"><strong>{name}</strong><span className="footnote">{about}</span></span>
        <span className="list-value amount">{usd(cost)}</span>
        <IconChevron className="chev disclosure" />
      </summary>
      <div className="row-detail">{children}</div>
    </details>
  );
}

function BatchRow({ batch: b }: { batch: GuideBatch }) {
  const cities = byCity([b]);
  return (
    <Row icon={<IconStack />} name={readable(b.id)} cost={b.cost_usd} about={`${date(b.ended_at)} · ${plural(b.guides, 'guide')}${cities.length ? ` in ${plural(cities.length, 'city', 'cities')}` : ''}`}>
      <Fact label="Cost per guide">{b.guides ? usd(b.cost_usd / b.guides, true) : '—'}</Fact>
      <Fact label="Written, but not used">{num(b.left_out)}</Fact>
      <Fact label="Replies that failed">{num(b.failed)}</Fact>
      <Fact label="Finished">{dateTime(b.ended_at)}{b.started_at ? `, after ${duration(b.ended_at.getTime() - b.started_at.getTime())}` : ''}</Fact>
      {b.model ? <Fact label="Model">{b.model}{b.prompt_version ? `, prompt ${b.prompt_version}` : ''}</Fact> : null}
      {cities.length ? (
        <div className="wide">
          <p className="caption">Guides per city</p>
          <p className="names num">{cities.map((c) => <span key={c.full}>{c.city} <strong className="strong">{num(c.guides)}</strong></span>)}</p>
        </div>
      ) : null}
    </Row>
  );
}

function SingleRow({ single: s }: { single: ManualGuides['single'] }) {
  return (
    <Row icon={<IconPencil />} name="One by one" cost={s.cost} about={`${plural(s.guides, 'guide')}, with narration · last one ${ago(s.last_at)}`}>
      <Fact label="Cost per guide">{usd(s.cost / s.guides, true)}</Fact>
      <Fact label="Replaced an older guide">{num(s.replaced)}</Fact>
      <Fact label="Last one">{dateTime(s.last_at)}</Fact>
    </Row>
  );
}

const Bars = ({ cities, most }: { cities: ReturnType<typeof byCity>; most: number }) => (
  <div className="hbars columns">
    {cities.map((c) => (
      <div key={c.full}>
        <div className="hbar-top"><span className="clip"><strong className="strong">{c.city}</strong> <span className="muted">{c.country}</span></span><span className="num strong">{num(c.guides)}</span></div>
        <div className="hbar-track"><div className="hbar-fill" style={{ width: `${(c.guides / most) * 100}%`, background: 'var(--accent)' }} /></div>
      </div>
    ))}
  </div>
);
/** Cities on the page from the start. The rest is one click away, unless it's just a few. */
const FIRST = 12;
const shown = (cities: number) => (cities > FIRST + 3 ? FIRST : cities);

export default async function ManualGuidesPage() {
  const session = await requirePagePermission('spend:read', '/guides');
  const manual = await session.cached('manual-guides', manualGuides);
  const { batches, unreported, single, opened, liveText } = manual;
  const t = totals(manual);
  const cities = byCity(batches);
  const head = <PageHead title="Manual guides" about="Guides we made ourselves before anyone opened the place, in batches or one by one: how many, where, and what they cost." />;

  if (!t.guides) {
    return (
      <>
        {head}
        <section className="card enter empty" style={i(1)}>
          <IconStack />
          <h2 className="title-3">None yet</h2>
          <p>Guides that a batch writes ahead, and those an admin has written one by one, are here after the next sync.</p>
        </section>
      </>
    );
  }

  return (
    <>
      {head}
      <section className="grid grid-4" aria-label="Key figures">
        <div className="card stat enter" style={i(1)}>
          <span className="stat-label">Made by hand</span>
          <span className="stat-value"><CountUp value={t.guides} /></span>
          <span className="caption num">{num(t.texts)} in batches · {num(single.guides)} one by one</span>
        </div>
        <div className="card stat enter" style={i(2)}>
          <span className="stat-label">What they cost</span>
          <span className="stat-value">{t.cost || !unreported ? <CountUp value={t.cost} format="usd" /> : '—'}</span>
          <span className="caption num">{unreported ? `without the ${num(unreported.texts)} whose cost isn’t known here yet` : `${usd(t.batchCost)} in batches · ${usd(single.cost)} one by one`}</span>
        </div>
        <div className="card stat enter" style={i(3)}>
          <span className="stat-label">Per guide in a batch</span>
          <span className="stat-value">{t.perText === null ? '—' : usd(t.perText, true)}</span>
          <span className="caption num">{liveText === null ? 'text only' : `text only. ${usd(liveText, true)} when someone waits for it`}</span>
        </div>
        <div className="card stat enter" style={i(4)}>
          <span className="stat-label">Opened so far</span>
          <span className="stat-value"><CountUp value={opened} /></span>
          <span className="caption num">{t.texts ? `${pct(opened / t.texts)} of the ones from batches` : 'none came from a batch'}</span>
        </div>
      </section>

      <section className="section enter" style={i(5)}>
        <h2 className="section-label">How they were made</h2>
        <div className="list">
          {unreported ? (
            <div className="list-row indent">
              <span className="tile quiet"><IconClock /></span>
              <span className="list-main">
                <strong>{plural(unreported.texts, 'text')} from a batch</strong>
                <span className="footnote">{date(unreported.at)} · The backend says which cities and what they cost from its next update on.</span>
              </span>
            </div>
          ) : null}
          {batches.map((b) => <BatchRow key={b.id} batch={b} />)}
          {single.guides ? <SingleRow single={single} /> : null}
        </div>
        <p className="list-footer">
          A batch writes only the text. It waits until someone is the first to open its place, and is read out then, which counts as that
          person’s use. A cost has everything in it: replies that failed, looking places up on the web, and texts that weren’t used.
        </p>
      </section>

      {cities.length ? (
        <section className="card section enter" style={i(6)}>
          <div className="card-head"><h2 className="title-3">By city</h2><span className="footnote num">{plural(cities.length, 'city', 'cities')}, from batches</span></div>
          <Bars cities={cities.slice(0, shown(cities.length))} most={cities[0]!.guides} />
          {cities.length > shown(cities.length) ? (
            <details className="show-more">
              <summary className="btn">Show all {num(cities.length)}</summary>
              <Bars cities={cities.slice(FIRST)} most={cities[0]!.guides} />
            </details>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
