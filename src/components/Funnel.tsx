// How many people got how far, as one bar per stage. The pale end of a bar is who was still there a stage before.
import type { ReactNode } from 'react';
import { num, pct } from '@/lib/format';

export function FunnelStage({ label, people, before, of, tall, children }: {
  label: string;
  people: number;
  /** People at the stage before, and at the start. */
  before: number;
  of: number;
  tall?: boolean;
  children?: ReactNode;
}) {
  const width = (n: number) => `${of ? (n / of) * 100 : 0}%`;
  return (
    <li>
      <div className="hbar-top">
        <strong className="strong">{label}</strong>
        <span className="num" style={{ whiteSpace: 'nowrap' }}><strong className="strong">{num(people)}</strong> <span className="muted">{of ? pct(people / of, 0) : '—'}</span></span>
      </div>
      <div className={`hbar-track${tall ? ' tall' : ''}`}>
        <div className="hbar-lost" style={{ width: width(before) }} />
        <div className="hbar-fill" style={{ width: width(people), background: 'var(--accent)' }} />
      </div>
      {children ? <div className="caption num" style={{ marginTop: 4 }}>{children}</div> : null}
    </li>
  );
}
