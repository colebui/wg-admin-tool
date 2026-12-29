import Link from 'next/link';
import type { CSSProperties } from 'react';
import { requirePagePermission, type Session } from '@/lib/session';
import { auditActor, auditHashes, auditTarget, listAudit, type AuditFilter } from '@/lib/audit';
import { appAuditLog, type AppAuditRow } from '@/lib/spend';
import { maskDetails } from '@/lib/mask';
import { typed } from '@/lib/text';
import { dateTime, ago, num, usd } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { FilterForm } from '@/components/FilterForm';
import { Segmented } from '@/components/Segmented';
import { AuditList, type AuditItem } from '@/components/AuditList';
import { VerifyChainButton } from '@/components/ActionForms';
import { IconDownload, IconSearch } from '@/components/Icons';

export const metadata = { title: 'Audit log' };

const PAGE = 60;
type Category = { value: string; label: string };
const LOGS = {
  dashboard: {
    label: 'Dashboard',
    about: 'Every admin action, sign-in, SCIM change and denied attempt. Append-only and hash-chained, so editing or deleting an entry breaks verification.',
    search: 'Search actor, target or action',
    // Names and addresses of people are left out of it then (listAudit).
    masked: 'Action or id (privacy mode)',
    categories: [
      { value: '', label: 'All actions' },
      { value: 'auth.', label: 'Sign-ins' },
      { value: 'scim.', label: 'SCIM provisioning' },
      { value: 'admin.', label: 'Admin roles' },
      { value: 'group.', label: 'Group mappings' },
      { value: 'appuser.', label: 'App users' },
      { value: 'trace.', label: 'Traces opened' },
      { value: 'event.', label: 'Local events' },
      { value: 'settings.', label: 'Dashboard settings' },
      { value: 'token.', label: 'SCIM tokens' },
      { value: 'privacy.', label: 'Privacy mode' },
      { value: 'access.', label: 'Access denied' },
      { value: 'sync.', label: 'Sync' },
      { value: 'audit.', label: 'Audit log' },
    ],
  },
  app: {
    label: 'World Guide',
    about: 'What World Guide’s own backend wrote down: deleted accounts, subscriptions, trial resets, tokens that people bought or were given, hidden events, guides made by hand, and World Guide’s own limits.',
    search: 'Search action, uid or event',
    masked: 'Search action, uid or event',
    categories: [
      { value: '', label: 'All actions' },
      { value: 'account.', label: 'Accounts' },
      { value: 'subscription.', label: 'Subscriptions' },
      { value: 'trial.', label: 'Trial resets' },
      { value: 'event.', label: 'Local events' },
      { value: 'guide.', label: 'Manual guides' },
      { value: 'budget.', label: 'Spending limits' },
      { value: 'tokens.', label: 'People’s tokens' },
    ],
  },
} as const satisfies Record<string, { label: string; about: string; search: string; masked: string; categories: readonly Category[] }>;

const PURSE: Record<string, string> = { ai: 'AI', google: 'Google Maps' };

/** What an entry of the app's own log was about: a person, an event, a pile of texts, or a spending limit. */
function appTarget(e: AppAuditRow, session: Session): string | null {
  if (e.target_uid) return session.mask(e.target_uid, 'id');
  const d = e.details;
  if (e.action.startsWith('budget.')) return `${PURSE[String(d.purse)] ?? String(d.purse)}, ${String(d.percent)}% of a ${String(d.period)}’s limit`;
  if (e.action === 'guide.prepare') return `${num(Number(d.count) || 0)} texts`;
  if (e.action === 'guide.batch') return `${num(Number(d.count) || 0)} guides for ${usd(Number(d.costUsd) || 0)}`;
  return typeof d.title === 'string' ? d.title : null;
}

const appItem = (e: AppAuditRow, session: Session): AuditItem => ({
  id: e.id, action: e.action, target: appTarget(e, session), outcome: e.action === 'budget.reached' ? 'failure' : 'success', ago: ago(e.occurred_at),
  by: e.actor_type === 'admin' ? `Admin · ${session.mask(e.actor_email ?? e.actor_id, e.actor_email ? 'email' : 'id')}` : e.actor_type === 'system' ? `System · ${e.actor_id ?? 'backend'}` : 'The user',
  facts: [['Time', dateTime(e.occurred_at)], ['Source', e.source ?? '—'], ['Details', JSON.stringify(maskDetails(e.action, e.details, session.privacy), null, 2)]],
});

type Params = { log?: string; q?: string; action?: string; outcome?: string; before?: string };

export default async function AuditPage({ searchParams }: { searchParams: Promise<Params> }) {
  const session = await requirePagePermission('audit:read', '/audit');
  const sp = await searchParams;
  const log = sp.log === 'app' ? 'app' : 'dashboard';
  const { about, search, masked, categories } = LOGS[log];
  const q = typed(sp.q, 100);
  const action = typed(sp.action, 100);
  const outcome = log === 'dashboard' && (sp.outcome === 'denied' || sp.outcome === 'failure' || sp.outcome === 'success') ? sp.outcome : undefined;
  const p = session.privacy;

  let items: AuditItem[];
  let older: string | undefined;
  if (log === 'app') {
    const before = sp.before && !Number.isNaN(Date.parse(sp.before)) ? new Date(sp.before) : undefined;
    const rows = await appAuditLog({ q, action, before, limit: PAGE });
    items = rows.map((e) => appItem(e, session));
    if (rows.length === PAGE) older = rows.at(-1)!.occurred_at.toISOString();
  } else {
    const filter: AuditFilter = { q, action, outcome, before: /^\d{1,15}$/.test(sp.before ?? '') ? Number(sp.before) : undefined, limit: PAGE };
    const rows = await listAudit(filter, p);
    items = rows.map((r): AuditItem => ({
      id: String(r.id), number: `#${r.id}`, action: r.action, target: auditTarget(r, p), outcome: r.outcome, ago: ago(r.occurred_at),
      by: `${r.actor_type === 'scim' ? 'SCIM · ' : r.actor_type === 'system' ? 'System · ' : ''}${auditActor(r, p)}`,
      facts: [
        ['Time', dateTime(r.occurred_at)], ['IP', session.mask(r.ip, 'ip') || '—'], ['User agent', r.user_agent ?? '—'],
        ['Details', JSON.stringify(maskDetails(r.action, r.details, p), null, 2)], ['Hash', auditHashes(r, p).hash], ['Previous', auditHashes(r, p).previous],
      ],
    }));
    if (rows.length === PAGE) older = String(rows.at(-1)!.id);
  }
  const qs = (patch: Record<string, string | undefined>) =>
    new URLSearchParams(Object.entries({ log: log === 'app' ? log : undefined, q, action, outcome, ...patch }).filter(([, v]) => v) as [string, string][]).toString();

  return (
    <>
      <PageHead title="Audit log" about={about}>
        <div className="row wrap">
          {log === 'dashboard' ? <><VerifyChainButton /><a className="btn" href={`/api/audit/export?${qs({})}`}><IconDownload /> Export CSV</a></> : null}
          <Segmented label="Log" value={log} options={[
            { value: 'dashboard', label: LOGS.dashboard.label, href: '/audit' },
            { value: 'app', label: LOGS.app.label, href: '/audit?log=app' },
          ]} />
        </div>
      </PageHead>

      <div className="row wrap enter" style={{ marginBottom: 14, '--i': 1 } as CSSProperties}>
        <FilterForm key={log} applied={{ q: q ?? '', action: action ?? '' }} action="/audit" className="row wrap" role="search" prefetch={false}>
          {log === 'app' ? <input type="hidden" name="log" value="app" /> : null}
          <span className="search"><IconSearch /><input className="input" name="q" defaultValue={q} placeholder={p ? masked : search} aria-label="Search audit log" /></span>
          <select className="select" name="action" defaultValue={action ?? ''} aria-label="Action type">
            {categories.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
          {outcome ? <input type="hidden" name="outcome" value={outcome} /> : null}
          <button className="btn">Filter</button>
        </FilterForm>
        <span className="spacer" />
        {log === 'dashboard' ? (
          <Segmented label="Outcome" value={outcome ?? 'all'} options={[
            { value: 'all', label: 'All', href: `/audit?${qs({ outcome: undefined })}` },
            { value: 'denied', label: 'Denied', href: `/audit?${qs({ outcome: 'denied' })}` },
            { value: 'failure', label: 'Failed', href: `/audit?${qs({ outcome: 'failure' })}` },
          ]} />
        ) : null}
      </div>

      <div className="enter" style={{ '--i': 2 } as CSSProperties}><AuditList items={items} /></div>
      {older ? <div style={{ marginTop: 14 }}><Link className="btn" prefetch={false} href={`/audit?${qs({ before: older })}`}>Older entries</Link></div> : null}
    </>
  );
}
