'use client';
import { Fragment, useState } from 'react';
import { IconBook, IconChevron, IconCoin, IconCompass, IconEyeSlash, IconGear, IconKey, IconList, IconLock, IconPerson, IconRefresh, IconShield, IconUsers, IconWarning } from './Icons';

/** One entry, already masked and put into words on the server. */
export interface AuditItem {
  id: string;
  action: string;
  target: string | null;
  by: string;
  ago: string;
  outcome: 'success' | 'denied' | 'failure';
  /** Shown at the end of the row, such as "#1042". */
  number?: string;
  /** What opens under the row. */
  facts: [label: string, value: string][];
}

const ICON: [string, typeof IconList][] = [
  ['scim.group', IconUsers], ['group.', IconUsers], ['scim.', IconShield], ['admin.', IconShield], ['token.', IconKey], ['auth.', IconPerson], ['appuser.limit', IconCoin], ['appuser.', IconPerson],
  ['access.', IconLock], ['sync.', IconRefresh], ['privacy.', IconEyeSlash], ['event.', IconCompass], ['guide.', IconBook], ['settings.', IconGear],
  ['budget.', IconWarning], ['tokens.', IconCoin], ['account.', IconPerson], ['trial.', IconPerson], ['subscription.', IconPerson],
];

function Entry({ e }: { e: AuditItem }) {
  // What's inside is only drawn once someone opens it. Sixty closed entries would otherwise be most of the page.
  const [seen, setSeen] = useState(false);
  const Icon = e.outcome === 'success' ? (ICON.find(([p]) => e.action.startsWith(p))?.[1] ?? IconList) : IconWarning;
  return (
    <details className="admin-row" onToggle={() => setSeen(true)}>
      <summary className="list-row indent">
        <span className={`tile ${e.outcome}`}><Icon /></span>
        <div className="list-main">
          <strong><span className="mono">{e.action}</span>{e.target ? <span className="muted"> · {e.target}</span> : null}</strong>
          <span className="footnote">{e.by} · {e.ago}</span>
        </div>
        {e.outcome !== 'success' ? <span className={`badge ${e.outcome === 'denied' ? 'bad' : 'warn'}`}>{e.action.startsWith('budget.') ? 'Reached' : e.outcome === 'denied' ? 'Denied' : 'Failed'}</span> : null}
        {e.number ? <span className="caption mono">{e.number}</span> : null}
        <IconChevron className="chev disclosure" />
      </summary>
      <div style={{ padding: '0 16px 16px 62px' }}>
        {seen ? (
          <dl className="kv">
            {e.facts.map(([label, value]) => <Fragment key={label}><dt>{label}</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{value}</dd></Fragment>)}
          </dl>
        ) : null}
      </div>
    </details>
  );
}

export function AuditList({ items }: { items: AuditItem[] }) {
  if (!items.length) return <div className="list"><div className="empty"><IconList /><span>No entries match.</span></div></div>;
  return <div className="list">{items.map((e) => <Entry key={e.id} e={e} />)}</div>;
}
