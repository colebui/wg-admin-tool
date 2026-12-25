'use client';
import { useEffect, useState } from 'react';
import { hashTarget } from '@/lib/format';
import { Chips, cityOptions } from './Chips';
import { HeatBadge, HeatMeter, Sparkline, type Heat, type SparkPoint } from './Heat';
import { IconChevron, IconExternal } from './Icons';

export interface TrendingRow {
  id: string;
  /** Null for a place the app doesn't show. */
  rank: number | null;
  name: string;
  city: string | null;
  category: string | null;
  score: number;
  heat: Heat | null;
  reasons: string[];
  /** Everything else that is known, as label and value. */
  facts: { label: string; value: string }[];
  points: SparkPoint[];
  source: { label: string; href: string } | null;
}

const FIRST = 40;
const NOT_SHOWN = ' not shown'; // no city is called this: names are trimmed

/** Trending places with their hot meter. A row opens to say why the place is trending. */
export function TrendingList({ rows }: { rows: TrendingRow[] }) {
  const [pick, setPick] = useState('');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  // A link such as /discover#place-abc (from search or Overview) opens that row. New rows alone don't open it once
  // more, or a renewed page would take back what someone has picked since.
  const show = () => {
    const row = rows.find((r) => r.id === hashTarget('place-'));
    if (!row) return;
    setPick(row.heat ? '' : NOT_SHOWN);
    setAll(true);
    setOpen(row.id);
    requestAnimationFrame(() => document.getElementById(`place-${row.id}`)?.scrollIntoView({ block: 'center' }));
  };
  useEffect(show, []);
  useEffect(() => {
    window.addEventListener('hashchange', show);
    return () => window.removeEventListener('hashchange', show);
  }, [rows]);

  const hot = rows.filter((r) => r.heat);
  const rest = rows.length - hot.length;
  const cities = cityOptions(hot);
  const chips = [...(cities.length ? cities : [{ value: '', label: 'All', n: hot.length }]), ...(rest ? [{ value: NOT_SHOWN, label: 'Not shown', n: rest }] : [])];
  const at = chips.some((c) => c.value === pick) ? pick : ''; // the last place of a city can go with a sync
  if (at !== pick) setPick(at); // for good, or the list would jump to it once it is there again
  const picked = at === NOT_SHOWN ? rows.filter((r) => !r.heat) : at ? hot.filter((r) => r.city === at) : hot;
  const shown = all ? picked : picked.slice(0, FIRST);

  return (
    <>
      {chips.length > 1 ? <div className="filters"><Chips label="Filter places" options={chips} value={at} onPick={setPick} /></div> : null}
      {at === NOT_SHOWN ? <p className="list-note">Known to the backend, not shown in the app: the news about them is old, their readers are back to normal, nobody has looked up yet why more people read about them, or the attention was bad news.</p> : null}
      <div className="list">
        {shown.map((r) => (
          <details key={r.id} id={`place-${r.id}`} className="admin-row hot" open={open === r.id} onToggle={(e) => e.currentTarget.open ? setOpen(r.id) : open === r.id && setOpen(null)}>
            <summary className="hot-row">
              <span className="hot-rank">{r.rank}</span>
              <span className="list-main"><strong>{r.name}</strong><span className="footnote">{[r.reasons[0], r.category, r.city].filter(Boolean).join(' · ')}</span></span>
              <HeatBadge heat={r.heat} />
              <span className="hot-spark"><Sparkline points={r.points} color={r.heat?.color ?? 'var(--series-other)'} label={`Score over the last 30 days, now ${Math.round(r.score)}`} /></span>
              <HeatMeter score={r.score} heat={r.heat} />
              <IconChevron className="chev disclosure" width={14} height={14} />
            </summary>
            <div className="hot-detail">
              {r.reasons.length || r.source ? (
                <div className="wide">
                  <p className="caption">Why</p>
                  {r.reasons.map((t) => <p key={t}>{t}</p>)}
                  {r.source ? <a className="footnote accent row source-link" href={r.source.href} target="_blank" rel="noreferrer noopener"><IconExternal width={13} height={13} /> {r.source.label}</a> : null}
                </div>
              ) : null}
              {r.facts.map((f) => <div key={f.label}><p className="caption">{f.label}</p><strong className="strong">{f.value}</strong></div>)}
            </div>
          </details>
        ))}
        {hot.length === 0 && at !== NOT_SHOWN ? <p className="empty">No place is trending right now.</p> : null}
      </div>
      {shown.length < picked.length ? <p style={{ marginTop: 14 }}><button type="button" className="btn" onClick={() => setAll(true)}>Show all {picked.length}</button></p> : null}
    </>
  );
}
