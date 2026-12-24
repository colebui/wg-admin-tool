'use client';
import { useEffect, useState } from 'react';
import { EventVisibility } from './ActionForms';
import { hashTarget } from '@/lib/format';
import { Chips, cityOptions } from './Chips';
import { IconExternal, IconEyeSlash } from './Icons';

export interface EventRow {
  id: string;
  title: string;
  place: string;
  city: string | null;
  from: string | null;
  to: string | null;
  /** "Every Thursday", "Dec 31" or "Until Jan 3". */
  occurs: string;
  category: string | null;
  sure: { label: string; tone: 'good' | 'warn' | '' };
  source: { label: string; href: string | null } | null;
  checked: string | null;
  hidden: boolean;
}
export interface EventDayRows {
  key: string;
  title: string;
  note: string;
  rows: EventRow[];
}

const HIDDEN = ' hidden';

/** What's on at places, grouped by the day it's next on. Editors can take an event out of the app. */
export function EventList({ days, canHide }: { days: EventDayRows[]; canHide: boolean }) {
  const [pick, setPick] = useState('');
  const [target, setTarget] = useState<string | null>(null);

  // A link such as /discover?show=events#event-abc (from search) shows and marks that event.
  useEffect(() => {
    const show = () => {
      const id = hashTarget('event-');
      if (id === null) return;
      setPick('');
      setTarget(id);
      requestAnimationFrame(() => document.getElementById(`event-${id}`)?.scrollIntoView({ block: 'center' }));
    };
    show();
    window.addEventListener('hashchange', show);
    return () => window.removeEventListener('hashchange', show);
  }, []);

  const every = days.flatMap((d) => d.rows);
  const hidden = every.filter((r) => r.hidden).length;
  const cities = cityOptions(every);
  const chips = [...(cities.length ? cities : [{ value: '', label: 'All', n: every.length }]), ...(hidden ? [{ value: HIDDEN, label: 'Hidden', n: hidden }] : [])];
  // The chosen one can go away: the last hidden event is back in the app, or a city has none left after a sync.
  const picked = chips.some((c) => c.value === pick) ? pick : '';
  if (picked !== pick) setPick(picked); // for good, or the list would jump to it once it is there again
  const wanted = (r: EventRow) => (picked === HIDDEN ? r.hidden : !picked || r.city === picked);

  return (
    <>
      {chips.length > 1 ? <div className="filters"><Chips label="Filter events" options={chips} value={picked} onPick={setPick} /></div> : null}
      {days.map((d) => ({ ...d, rows: d.rows.filter(wanted) })).filter((d) => d.rows.length).map((d) => (
        <section key={d.key} className="group">
          <h2 className="day-head">{d.title} <span>{d.note}</span></h2>
          <div className="list">
            {d.rows.map((r) => (
              <div key={r.id} id={`event-${r.id}`} className="event-row" data-hidden={r.hidden} data-target={target === r.id || undefined}>
                <span className="event-time">{r.from ? <strong>{r.from}</strong> : <span className="caption">No time given</span>}{r.to ? <span className="caption">to {r.to}</span> : null}</span>
                <span className="event-bar" />
                <div className="event-main list-main">
                  <strong>{r.title}</strong>
                  <span className="footnote">{[r.place, r.city, r.occurs].filter(Boolean).join(' · ')}</span>
                </div>
                <div className="event-side">
                  <span className="event-tags">
                    {r.category ? <span className="badge">{r.category}</span> : null}
                    {r.hidden ? <span className="badge warn"><IconEyeSlash /> Hidden</span> : <span className={`badge ${r.sure.tone}`} title={r.checked ? `Last checked ${r.checked}` : undefined}>{r.sure.label}</span>}
                  </span>
                  {r.source?.href ? (
                    <a className="btn plain small" href={r.source.href} target="_blank" rel="noreferrer noopener" aria-label={`Where this was found: ${r.source.label}`} title={r.source.label}><IconExternal /><span className="btn-text">Source</span></a>
                  ) : null}
                  {/* A new one when the event changes sides: what went wrong with bringing it back would open the sheet that hides it. */}
                  {canHide ? <EventVisibility key={String(r.hidden)} id={r.id} title={r.title} hidden={r.hidden} /> : null}
                </div>
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
