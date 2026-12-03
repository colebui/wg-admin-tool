import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { listAudit, type AuditFilter, type AuditRow } from '@/lib/audit';
import { maskJson, mask } from '@/lib/mask';
import { dateTime, ago } from '@/lib/format';
import { Segmented } from '@/components/Segmented';
import { VerifyChainButton } from '@/components/ActionForms';
import { IconDownload, IconSearch, IconShield, IconKey, IconPerson, IconUsers, IconLock, IconRefresh, IconEyeSlash, IconWarning, IconList, IconChevron } from '@/components/Icons';

export const metadata = { title: 'Audit log' };

const CATEGORIES = [
  { value: '', label: 'All actions' },
  { value: 'auth.', label: 'Sign-ins' },
  { value: 'scim.', label: 'SCIM provisioning' },
  { value: 'admin.', label: 'Admin roles' },
  { value: 'group.', label: 'Group mappings' },
  { value: 'appuser.', label: 'App users' },
  { value: 'token.', label: 'Tokens' },
  { value: 'privacy.', label: 'Privacy mode' },
  { value: 'access.', label: 'Access denied' },
  { value: 'sync.', label: 'Sync' },
  { value: 'audit.', label: 'Audit log' },
];

function iconFor(action: string) {
  if (action.startsWith('scim.group') || action.startsWith('group.')) return <IconUsers />;
  if (action.startsWith('scim.') || action.startsWith('admin.')) return <IconShield />;
  if (action.startsWith('token.')) return <IconKey />;
  if (action.startsWith('auth.')) return <IconPerson />;
  if (action.startsWith('access.')) return <IconLock />;
  if (action.startsWith('sync.')) return <IconRefresh />;
  if (action.startsWith('privacy.')) return <IconEyeSlash />;
  return <IconList />;
}

function describe(r: AuditRow, privacy: boolean) {
  const target = r.target_name
    ? privacy ? mask(r.target_name, r.target_name.includes('@') ? 'email' : r.target_type === 'group' || r.target_type === 'token' ? 'text' : 'name') : r.target_name
    : r.target_id ? (privacy && r.target_type !== 'permission' ? mask(r.target_id, 'id') : r.target_id) : null;
  // Group and token names are org structure, not personal data: show them.
  const shownTarget = r.target_type === 'group' || r.target_type === 'token' || r.target_type === 'world_guide' ? r.target_name ?? target : target;
  return shownTarget;
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string; action?: string; outcome?: string; before?: string }> }) {
  const session = await requirePagePermission('audit:read', '/audit');
  const sp = await searchParams;
  const outcome = sp.outcome === 'denied' || sp.outcome === 'failure' || sp.outcome === 'success' ? sp.outcome : undefined;
  const filter: AuditFilter = { q: sp.q?.trim() || undefined, action: sp.action || undefined, outcome, before: sp.before ? Number(sp.before) : undefined, limit: 60 };
  const rows = await listAudit(filter);
  const p = session.privacy;
  const qs = (patch: Record<string, string | undefined>) => {
    const merged = { q: filter.q, action: filter.action, outcome, ...patch };
    return new URLSearchParams(Object.entries(merged).filter(([, v]) => v) as [string, string][]).toString();
  };

  return (
    <>
      <div className="page-head enter">
        <div>
          <h1 className="large-title">Audit log</h1>
          <p className="subhead">Every admin action, sign-in, SCIM change and denied attempt. Entries are append-only and hash-chained, so editing or deleting one breaks verification.</p>
        </div>
        <div className="row wrap">
          <VerifyChainButton />
          <a className="btn" href={`/api/audit/export?${qs({})}`}><IconDownload /> Export CSV</a>
        </div>
      </div>

      <div className="row wrap enter" style={{ marginBottom: 14, '--i': 1 } as CSSProperties}>
        <form className="row wrap" role="search">
          <span className="search"><IconSearch /><input className="input" name="q" defaultValue={filter.q} placeholder="Search actor, target or action" aria-label="Search audit log" /></span>
          <select className="select" name="action" defaultValue={filter.action ?? ''} aria-label="Action type">
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          {outcome ? <input type="hidden" name="outcome" value={outcome} /> : null}
          <button className="btn">Filter</button>
        </form>
        <span className="spacer" />
        <Segmented label="Outcome" value={outcome ?? 'all'} options={[
          { value: 'all', label: 'All', href: `/audit?${qs({ outcome: undefined })}` },
          { value: 'denied', label: 'Denied', href: `/audit?${qs({ outcome: 'denied' })}` },
          { value: 'failure', label: 'Failed', href: `/audit?${qs({ outcome: 'failure' })}` },
        ]} />
      </div>

      <div className="list enter" style={{ '--i': 2 } as CSSProperties}>
        {rows.map((r) => {
          const target = describe(r, p);
          const actor = r.actor_type === 'admin' && r.actor_name ? (p ? mask(r.actor_name, r.actor_name.includes('@') ? 'email' : 'name') : r.actor_name) : r.actor_name ?? r.actor_type;
          return (
            <details key={r.id} className="admin-row">
              <summary className="list-row indent" style={{ cursor: 'pointer', listStyle: 'none' }}>
                <span className="avatar" style={{ background: r.outcome === 'success' ? 'var(--accent-soft)' : r.outcome === 'denied' ? 'var(--bad-soft)' : 'var(--warn-soft)', color: r.outcome === 'success' ? 'var(--accent-text)' : r.outcome === 'denied' ? 'var(--bad)' : 'var(--warn)' }}>
                  {r.outcome === 'success' ? iconFor(r.action) : <IconWarning />}
                </span>
                <div className="list-main">
                  <strong><span className="mono" style={{ fontSize: '0.86em' }}>{r.action}</span>{target ? <span className="muted" style={{ fontWeight: 400 }}> · {target}</span> : null}</strong>
                  <span className="footnote">{r.actor_type === 'scim' ? 'SCIM · ' : r.actor_type === 'system' ? 'System · ' : ''}{actor} · {ago(r.occurred_at)}</span>
                </div>
                {r.outcome !== 'success' ? <span className={`badge ${r.outcome === 'denied' ? 'bad' : 'warn'}`}>{r.outcome === 'denied' ? 'Denied' : 'Failed'}</span> : null}
                <span className="caption mono" title={r.hash}>#{r.id}</span>
                <IconChevron className="chev disclosure" />
              </summary>
              <div style={{ padding: '0 16px 16px 62px' }} className="stack">
                <dl className="kv">
                  <dt>Time</dt><dd>{dateTime(r.occurred_at)}</dd>
                  <dt>IP</dt><dd className="mono">{r.ip ? (p ? mask(r.ip, 'ip') : r.ip) : '—'}</dd>
                  <dt>User agent</dt><dd>{r.user_agent ?? '—'}</dd>
                  <dt>Details</dt><dd><pre className="mono" style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{JSON.stringify(maskJson(r.details, p), null, 2)}</pre></dd>
                  <dt>Hash</dt><dd className="mono" style={{ wordBreak: 'break-all' }}>{r.hash}</dd>
                  <dt>Previous</dt><dd className="mono" style={{ wordBreak: 'break-all' }}>{r.prev_hash ?? 'genesis'}</dd>
                </dl>
              </div>
            </details>
          );
        })}
        {rows.length === 0 ? <div className="empty"><IconList /><span>No entries match.</span></div> : null}
      </div>
      {rows.length === 60 ? (
        <div style={{ marginTop: 14 }}><Link className="btn" href={`/audit?${qs({ before: String(rows.at(-1)!.id) })}`}>Older entries</Link></div>
      ) : null}
    </>
  );
}
