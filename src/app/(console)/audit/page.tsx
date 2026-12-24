import Form from 'next/form';
import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission } from '@/lib/session';
import { auditActor, auditTarget, listAudit, type AuditFilter } from '@/lib/audit';
import { maskJson } from '@/lib/mask';
import { dateTime, ago } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { Segmented } from '@/components/Segmented';
import { AuditList, type AuditItem } from '@/components/AuditList';
import { VerifyChainButton } from '@/components/ActionForms';
import { IconDownload, IconSearch } from '@/components/Icons';

export const metadata = { title: 'Audit log' };

const PAGE = 60;
const CATEGORIES = [
  { value: '', label: 'All actions' },
  { value: 'auth.', label: 'Sign-ins' },
  { value: 'scim.', label: 'SCIM provisioning' },
  { value: 'admin.', label: 'Admin roles' },
  { value: 'group.', label: 'Group mappings' },
  { value: 'appuser.', label: 'App users' },
  { value: 'trace.', label: 'Traces opened' },
  { value: 'event.', label: 'Local events' },
  { value: 'settings.', label: 'Dashboard settings' },
  { value: 'token.', label: 'Tokens' },
  { value: 'privacy.', label: 'Privacy mode' },
  { value: 'access.', label: 'Access denied' },
  { value: 'sync.', label: 'Sync' },
  { value: 'audit.', label: 'Audit log' },
];

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ q?: string; action?: string; outcome?: string; before?: string }> }) {
  const session = await requirePagePermission('audit:read', '/audit');
  const sp = await searchParams;
  const outcome = sp.outcome === 'denied' || sp.outcome === 'failure' || sp.outcome === 'success' ? sp.outcome : undefined;
  const filter: AuditFilter = { q: sp.q?.trim() || undefined, action: sp.action || undefined, outcome, before: /^\d{1,15}$/.test(sp.before ?? '') ? Number(sp.before) : undefined, limit: PAGE };
  const rows = await listAudit(filter);
  const p = session.privacy;
  const items = rows.map((r): AuditItem => ({
    id: r.id, action: r.action, target: auditTarget(r, p), outcome: r.outcome, ago: ago(r.occurred_at), time: dateTime(r.occurred_at),
    by: `${r.actor_type === 'scim' ? 'SCIM · ' : r.actor_type === 'system' ? 'System · ' : ''}${auditActor(r, p)}`,
    ip: session.mask(r.ip, 'ip') || '—', agent: r.user_agent ?? '—', details: JSON.stringify(maskJson(r.details, p), null, 2), hash: r.hash, prev: r.prev_hash ?? 'genesis',
  }));
  const qs = (patch: Record<string, string | undefined>) => {
    const merged = { q: filter.q, action: filter.action, outcome, ...patch };
    return new URLSearchParams(Object.entries(merged).filter(([, v]) => v) as [string, string][]).toString();
  };

  return (
    <>
      <PageHead title="Audit log" about="Every admin action, sign-in, SCIM change and denied attempt. Entries are append-only and hash-chained, so editing or deleting one breaks verification.">
        <div className="row wrap">
          <VerifyChainButton />
          <a className="btn" href={`/api/audit/export?${qs({})}`}><IconDownload /> Export CSV</a>
        </div>
      </PageHead>

      <div className="row wrap enter" style={{ marginBottom: 14, '--i': 1 } as CSSProperties}>
        <Form action="/audit" className="row wrap" role="search" prefetch={false}>
          <span className="search"><IconSearch /><input className="input" name="q" defaultValue={filter.q} placeholder="Search actor, target or action" aria-label="Search audit log" /></span>
          <select className="select" name="action" defaultValue={filter.action ?? ''} aria-label="Action type">
            {CATEGORIES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          {outcome ? <input type="hidden" name="outcome" value={outcome} /> : null}
          <button className="btn">Filter</button>
        </Form>
        <span className="spacer" />
        <Segmented label="Outcome" value={outcome ?? 'all'} options={[
          { value: 'all', label: 'All', href: `/audit?${qs({ outcome: undefined })}` },
          { value: 'denied', label: 'Denied', href: `/audit?${qs({ outcome: 'denied' })}` },
          { value: 'failure', label: 'Failed', href: `/audit?${qs({ outcome: 'failure' })}` },
        ]} />
      </div>

      <div className="enter" style={{ '--i': 2 } as CSSProperties}><AuditList items={items} /></div>
      {rows.length === PAGE ? (
        <div style={{ marginTop: 14 }}><Link className="btn" prefetch={false} href={`/audit?${qs({ before: String(rows.at(-1)!.id) })}`}>Older entries</Link></div>
      ) : null}
    </>
  );
}
