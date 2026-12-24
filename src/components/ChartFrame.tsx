'use client';
import { useState, type ReactNode } from 'react';
import { IconTable } from './Icons';

/** Every chart's surroundings: its legend, and the same numbers as a table at the press of a button. */
export function ChartFrame({ legend, table, children }: { legend: ReactNode; table: { caption: string; head: string[]; rows: () => (string | number)[][] }; children: ReactNode }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <>
      <div className="row" style={{ marginBottom: 10, minHeight: 28 }}>
        <div className="legend">{legend}</div>
        <span className="spacer" />
        <button type="button" className="btn small" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>
          <IconTable /> {asTable ? 'Chart' : 'Table'}
        </button>
      </div>
      {asTable ? (
        <div className="table-wrap chart-table">
          <table className="table">
            <caption className="sr-only">{table.caption}</caption>
            <thead><tr>{table.head.map((h, i) => <th key={h} className={i ? 'r' : undefined}>{h}</th>)}</tr></thead>
            <tbody>{table.rows().map((r) => <tr key={r[0]}>{r.map((v, i) => <td key={i} className={i ? 'r' : undefined}>{v}</td>)}</tr>)}</tbody>
          </table>
        </div>
      ) : children}
    </>
  );
}

/** The numbers of the day being read, beside it. The space before it gives way, so it never leaves the chart on a narrow screen. */
export function Tooltip({ left, before, children }: { left: number; before: boolean; children: ReactNode }) {
  return (
    <div className="tooltip-row" style={{ flexDirection: before ? 'row-reverse' : 'row' }}>
      <span style={{ flex: `0 1 calc(${(before ? 1 - left : left) * 100}% + 14px)` }} />
      <div className="tooltip">{children}</div>
    </div>
  );
}
