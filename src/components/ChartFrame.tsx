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

export function Tooltip({ left, before, children }: { left: number; before: boolean; children: ReactNode }) {
  return (
    <div className="tooltip" style={{ left: `${left * 100}%`, top: 8, transform: `translateX(${before ? 'calc(-100% - 14px)' : '14px'})` }}>
      {children}
    </div>
  );
}
