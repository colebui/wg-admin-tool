'use client';
import { useEffect, useState } from 'react';
import { Chips, cityOptions } from './Chips';
import { HeatBadge, HeatMeter, Sparkline, type Heat } from './Heat';
import { IconChevron } from './Icons';

export interface TrendingRow {
  id: string;
  rank: number;
  name: string;
  city: string | null;
  score: number;
  heat: Heat | null;
  /** "+42%", or null when the backend doesn't have enough history. */
  week: string | null;
  month: string | null;
  reasons: string[];
  signals: { label: string; value: string; source: string | null }[];
  points: number[];
  since: string | null;
}

const FIRST = 40;

/** Trending places with their hot meter. A row opens to say why the place is trending. */
export function TrendingList({ rows }: { rows: TrendingRow[] }) {
  const [city, setCity] = useState('');
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  // A link such as /discover#place-abc (from search or Overview) opens that row.
  useEffect(() => {
    const show = () => {
      const id = decodeURIComponent(window.location.hash.replace(/^#place-/, ''));
      if (!window.location.hash.startsWith('#place-') || !rows.some((r) => r.id === id)) return;
      setCity('');
      setAll(rows.findIndex((r) => r.id === id) >= FIRST);
      setOpen(id);
      requestAnimationFrame(() => document.getElementById(`place-${id}`)?.scrollIntoView({ block: 'center' }));
    };
    show();
    window.addEventListener('hashchange', show);
    return () => window.removeEventListener('hashchange', show);
  }, [rows]);

  const chips = cityOptions(rows);
  const inCity = city ? rows.filter((r) => r.city === city) : rows;
  const shown = all ? inCity : inCity.slice(0, FIRST);

  return (
    <>
      {chips.length ? <Chips label="City" options={chips} value={city} onPick={setCity} /> : null}
      <div className="list" style={{ marginTop: chips.length ? 14 : 0 }}>
        {shown.map((r) => (
          <details key={r.id} id={`place-${r.id}`} className="admin-row hot" open={open === r.id} onToggle={(e) => e.currentTarget.open ? setOpen(r.id) : open === r.id && setOpen(null)}>
            <summary className="hot-row">
              <span className="hot-rank">{r.rank}</span>
              <span className="list-main"><strong>{r.name}</strong><span className="footnote">{[r.city, r.week ? `${r.week} this week` : null].filter(Boolean).join(' · ')}</span></span>
              <HeatBadge heat={r.heat} />
              <span className="hot-spark"><Sparkline points={r.points} color={r.heat?.color ?? 'var(--series-other)'} label={`Score over the last ${r.points.length} days, from ${Math.round(r.points[0] ?? 0)} to ${Math.round(r.score)}`} /></span>
              <HeatMeter score={r.score} heat={r.heat} />
              <IconChevron className="chev disclosure" width={14} height={14} />
            </summary>
            <div className="hot-detail">
              {r.reasons.length ? (
                <div className="wide">
                  <p className="caption">Why</p>
                  {r.reasons.map((t) => <p key={t}>{t}</p>)}
                </div>
              ) : null}
              {[
                ...r.signals,
                ...(r.week ? [{ label: 'Compared with last week', value: r.week, source: null }] : []),
                ...(r.month ? [{ label: 'Compared with last month', value: r.month, source: null }] : []),
                ...(r.since ? [{ label: 'On the list since', value: r.since, source: null }] : []),
              ].map((s) => (
                <div key={`${s.source}-${s.label}`}>
                  <p className="caption">{s.label}</p>
                  <strong className="strong">{s.value}</strong>
                  {s.source ? <p className="caption">from {s.source}</p> : null}
                </div>
              ))}
            </div>
          </details>
        ))}
      </div>
      {shown.length < inCity.length ? <p style={{ marginTop: 14 }}><button type="button" className="btn" onClick={() => setAll(true)}>Show all {inCity.length}</button></p> : null}
    </>
  );
}
