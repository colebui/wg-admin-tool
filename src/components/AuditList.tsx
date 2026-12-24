'use client';
import { useState } from 'react';
import { IconChevron, IconCompass, IconEyeSlash, IconGear, IconKey, IconList, IconLock, IconPerson, IconRefresh, IconShield, IconUsers, IconWarning } from './Icons';

/** One entry, already masked and put into words on the server. */
export interface AuditItem {
  id: number;
  action: string;
  target: string | null;
  by: string;
  ago: string;
  outcome: 'success' | 'denied' | 'failure';
  time: string;
  ip: string;
  agent: string;
  details: string;
  hash: string;
  prev: string;
}

const ICON: [string, typeof IconList][] = [
  ['scim.group', IconUsers], ['group.', IconUsers], ['scim.', IconShield], ['admin.', IconShield], ['token.', IconKey], ['auth.', IconPerson], ['appuser.', IconPerson],
  ['access.', IconLock], ['sync.', IconRefresh], ['privacy.', IconEyeSlash], ['event.', IconCompass], ['settings.', IconGear],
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
        {e.outcome !== 'success' ? <span className={`badge ${e.outcome === 'denied' ? 'bad' : 'warn'}`}>{e.outcome === 'denied' ? 'Denied' : 'Failed'}</span> : null}
        <span className="caption mono">#{e.id}</span>
        <IconChevron className="chev disclosure" />
      </summary>
      <div style={{ padding: '0 16px 16px 62px' }}>
        {seen ? (
          <dl className="kv">
            <dt>Time</dt><dd>{e.time}</dd>
            <dt>IP</dt><dd>{e.ip}</dd>
            <dt>User agent</dt><dd>{e.agent}</dd>
            <dt>Details</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{e.details}</dd>
            <dt>Hash</dt><dd>{e.hash}</dd>
            <dt>Previous</dt><dd>{e.prev}</dd>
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
