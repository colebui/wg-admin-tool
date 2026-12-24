'use client';

/** One row of filters. Picking one is instant: the rows are already in the page. */
export function Chips({ options, value, onPick, label }: { options: { value: string; label: string; n: number }[]; value: string; onPick: (v: string) => void; label: string }) {
  return (
    <div className="chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="chip" aria-pressed={o.value === value} onClick={() => onPick(o.value)}>
          {o.label} <span>{o.n}</span>
        </button>
      ))}
    </div>
  );
}

const ALL = '';
/** Cities as filter options, "All" first, most rows first. Nothing when there is only one city to pick. */
export function cityOptions(rows: { city: string | null }[]) {
  const n = new Map<string, number>();
  for (const r of rows) if (r.city) n.set(r.city, (n.get(r.city) ?? 0) + 1);
  const cities = [...n].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([city, count]) => ({ value: city, label: city, n: count }));
  return cities.length > 1 ? [{ value: ALL, label: 'All', n: rows.length }, ...cities] : [];
}
