import type { CSSProperties } from 'react';
import { requireSession } from '@/lib/session';
import { config } from '@/lib/config';
import { listTokens } from '@/lib/tokens';
import Link from 'next/link';
import { syncStatus, TRACES_NOT_DEPLOYED } from '@/lib/worldguide';
import { permissionsFor, PERMISSIONS, ROLE_LABEL } from '@/lib/rbac';
import { adminLabel } from '@/lib/admins';
import { ago } from '@/lib/format';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { CreateTokenForm, RevokeTokenForm, SyncButton, Locked } from '@/components/ActionForms';
import { IconCheck, IconChevron, IconWarning, IconLogout } from '@/components/Icons';
import { signOut } from '../../actions';

export const metadata = { title: 'Settings' };

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="list-row">
      <span className="list-main">{label}</span>
      <span className="list-value" style={{ maxWidth: '62%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{children}</span>
    </div>
  );
}

const Ok = ({ ok, yes = 'Configured', no = 'Not configured' }: { ok: boolean; yes?: string; no?: string }) =>
  ok ? <span className="badge good"><IconCheck /> {yes}</span> : <span className="badge warn"><IconWarning /> {no}</span>;

export default async function SettingsPage() {
  const session = await requireSession();
  const p = session.privacy;
  const [tokens, sync] = await Promise.all([session.can('tokens:manage') ? listTokens('scim') : Promise.resolve([]), syncStatus()]);
  const entra = config.entra;
  const wg = config.worldGuide;
  const name = adminLabel(session.admin);

  return (
    <>
      <div className="page-head enter"><div><h1 className="large-title">Settings</h1></div></div>
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <section className="enter" style={{ '--i': 1 } as CSSProperties}>
            <h2 className="section-label">Your account</h2>
            <div className="list">
              <div className="list-row indent">
                <Avatar id={session.admin.id} name={p ? session.mask(name, 'name') : name} />
                <div className="list-main">
                  <strong><Sensitive value={name} kind="name" privacy={p} /></strong>
                  <span className="footnote"><Sensitive value={session.admin.user_name} kind="email" privacy={p} /></span>
                </div>
                <span className={`badge ${session.role}`}>{ROLE_LABEL[session.role]}</span>
              </div>
              <div className="list-row" style={{ alignItems: 'flex-start', flexDirection: 'column', gap: 6 }}>
                <span className="footnote">You can</span>
                <div className="row wrap" style={{ gap: 6 }}>
                  {permissionsFor(session.role).map((perm) => <span key={perm} className="badge">{PERMISSIONS[perm].label}</span>)}
                </div>
              </div>
              <Link href="/admins" className="list-row">
                <span className="list-main">Admins, groups and roles</span>
                <IconChevron width={12} height={12} style={{ color: 'var(--faint)' }} />
              </Link>
              <form action={signOut} className="list-row">
                <button className="btn plain" style={{ paddingLeft: 0, color: 'var(--bad)' }}><IconLogout /> Sign out</button>
              </form>
            </div>
          </section>

          <section className="enter" style={{ '--i': 2 } as CSSProperties}>
            <h2 className="section-label">Privacy mode</h2>
            <div className="list">
              <Row label="Status">{session.privacy ? <span className="badge good"><IconCheck /> On</span> : <span className="badge warn">Off</span>}</Row>
              <Row label="Locked">{config.forcePrivacyMode ? 'By server (FORCE_PRIVACY_MODE)' : session.privacyLocked ? 'Viewers can’t turn it off' : 'No'}</Row>
            </div>
            <p className="list-footer">Emails, names, uids, Entra ids and IP addresses are replaced with *** on the server before the page is sent, so nothing sensitive reaches the browser or a screen recording. Turning it off needs the editor role and is audited.</p>
          </section>

          <section className="enter" style={{ '--i': 3 } as CSSProperties}>
            <h2 className="section-label">Single sign-on (Microsoft Entra ID)</h2>
            <div className="list">
              <Row label="OIDC"><Ok ok={entra.configured} /></Row>
              <Row label="Tenant ID"><span className="mono"><Sensitive value={entra.tenantId} kind="id" privacy={p} fallback="—" /></span></Row>
              <Row label="Client ID"><span className="mono"><Sensitive value={entra.clientId} kind="id" privacy={p} fallback="—" /></span></Row>
              <Row label="Redirect URI"><span className="mono">{entra.redirectUri}</span></Row>
              <Row label="Sign-in policy">{config.allowJit ? 'Anyone in the tenant (role from groups)' : 'SCIM-provisioned admins only'}</Row>
              <Row label="Bootstrap owners">{config.bootstrapOwners.length}</Row>
            </div>
          </section>
        </div>

        <div className="stack">
          <section className="enter" style={{ '--i': 2 } as CSSProperties}>
            <h2 className="section-label">SCIM provisioning</h2>
            <div className="list">
              <Row label="Tenant URL"><span className="mono">{config.appUrl}/scim/v2</span></Row>
              {tokens.map((t) => (
                <div key={t.id} className="list-row" style={{ opacity: t.revoked_at ? 0.5 : 1 }}>
                  <div className="list-main">
                    <strong>{t.name}</strong>
                    <span className="footnote">
                      <span className="mono">{p ? '***' : `${t.prefix}…`}</span> · created {ago(t.created_at)}{t.created_by_name ? <> by <Sensitive value={t.created_by_name} kind="name" privacy={p} /></> : null} · {t.last_used_at ? `used ${ago(t.last_used_at)}` : 'never used'}
                    </span>
                  </div>
                  {t.revoked_at ? <span className="badge">Revoked</span> : <RevokeTokenForm id={t.id} />}
                </div>
              ))}
              <div className="list-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                {session.can('tokens:manage') ? <CreateTokenForm /> : <Locked text="Only owners can see and manage SCIM tokens." />}
              </div>
            </div>
            <p className="list-footer">Supports Users and Groups (create, update, PATCH, deactivate, delete) with userName, externalId and displayName filters. See docs/SCIM.md.</p>
          </section>

          <section className="enter" style={{ '--i': 3 } as CSSProperties}>
            <h2 className="section-label">World Guide backend</h2>
            <div className="list">
              <Row label="adminApi"><Ok ok={wg.configured} yes="Connected" /></Row>
              {(['users', 'usage', 'audit', 'traces'] as const).map((stream) => {
                const s = sync.find((x) => x.stream === stream);
                const label = { users: 'Users', usage: 'Usage events', audit: 'App audit events', traces: 'Traces (OpenTelemetry)' }[stream];
                return (
                  <Row key={stream} label={label}>
                    {s?.last_error === TRACES_NOT_DEPLOYED
                      ? <span className="badge warn" title={s.last_error}><IconWarning /> Backend not deployed</span>
                      : s?.last_error ? <span className="badge bad" title={s.last_error}>Error</span> : s?.last_ok_at ? `synced ${ago(s.last_ok_at)}` : 'never synced'}
                  </Row>
                );
              })}
              <div className="list-row">
                {session.can('sync:run') ? <SyncButton configured={wg.configured} /> : <Locked text="Editors can run a sync." />}
              </div>
            </div>
            <p className="list-footer">{wg.configured ? 'Pulls new users, usage and audit events and OpenTelemetry traces from the adminApi Cloud Function. Schedule GET /api/cron/sync to keep it fresh.' : 'Showing seeded demo data. Set WORLD_GUIDE_ADMIN_API_URL and WORLD_GUIDE_ADMIN_API_KEY to pull real usage.'}</p>
          </section>
        </div>
      </div>
    </>
  );
}
