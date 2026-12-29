import type { CSSProperties, ReactNode } from 'react';
import { requireSession } from '@/lib/session';
import { config } from '@/lib/config';
import { listTokens } from '@/lib/tokens';
import { syncStatus, NOT_DEPLOYED, STREAMS, STREAM_NAMES } from '@/lib/worldguide';
import { permissionsFor, PERMISSIONS, ROLE_LABEL } from '@/lib/rbac';
import { adminLabel } from '@/lib/admins';
import { ago, num } from '@/lib/format';
import { PageHead } from '@/components/PageHead';
import { Sensitive } from '@/components/Sensitive';
import { Avatar } from '@/components/Avatar';
import { FastLink } from '@/components/FastLink';
import { CreateTokenForm, RevokeTokenForm, SyncButton, Locked } from '@/components/ActionForms';
import { SignOutForm } from '@/components/SignOutForm';
import { IconCheck, IconChevron, IconCoin, IconFunnel, IconGauge, IconList, IconPlug, IconShield, IconStack, IconWarning, IconLogout } from '@/components/Icons';

export const metadata = { title: 'Settings' };

const i = (n: number) => ({ '--i': n }) as CSSProperties;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="list-row">
      <span className="list-main">{label}</span>
      <span className="list-value clip" style={{ maxWidth: '62%' }}>{children}</span>
    </div>
  );
}

function Section({ title, n, children, footer }: { title: string; n: number; children: ReactNode; footer?: ReactNode }) {
  return (
    <section className="enter" style={i(n)}>
      <h2 className="section-label">{title}</h2>
      <div className="list">{children}</div>
      {footer ? <p className="list-footer">{footer}</p> : null}
    </section>
  );
}

const Ok = ({ ok, yes = 'Configured', no = 'Not configured' }: { ok: boolean; yes?: string; no?: string }) =>
  ok ? <span className="badge good"><IconCheck /> {yes}</span> : <span className="badge warn"><IconWarning /> {no}</span>;

export default async function SettingsPage() {
  const session = await requireSession();
  const p = session.privacy;
  const canTokens = session.can('tokens:manage');
  const [tokens, sync] = await Promise.all([canTokens ? listTokens('scim') : [], session.cached('sync', syncStatus)]);
  const entra = config.entra;
  const connected = config.worldGuide.configured && !session.demoData;
  const name = adminLabel(session.admin);
  const more = [
    { href: '/funnels', label: 'Funnels', about: 'Where people stop during their free days', icon: <IconFunnel /> },
    { href: '/tokens', label: 'Tokens', about: 'Who used how much of their month', icon: <IconCoin /> },
    { href: '/risk', label: 'Risk', about: 'Who looks like a bot', icon: <IconGauge /> },
    { href: '/guides', label: 'Manual guides', about: 'Made in batches or one by one', icon: <IconStack /> },
    { href: '/connections', label: 'Connections', about: 'Every service, and how it’s doing', icon: <IconPlug /> },
    { href: '/admins', label: 'Admins & roles', about: 'Who can do what here', icon: <IconShield /> },
    ...(session.can('audit:read') ? [{ href: '/audit', label: 'Audit log', about: 'Everything that was done here', icon: <IconList /> }] : []),
  ];

  return (
    <>
      <PageHead title="Settings" />
      <div className="grid grid-2" style={{ alignItems: 'start' }}>
        <div className="stack" style={{ gap: 26 }}>
          <Section title="Your account" n={1}>
            <div className="list-row indent">
              <Avatar id={session.admin.id} name={session.mask(name, 'name')} />
              <div className="list-main">
                <strong><Sensitive value={name} kind="name" privacy={p} /></strong>
                <span className="footnote"><Sensitive value={session.admin.user_name} kind="email" privacy={p} /></span>
              </div>
              <span className={`badge ${session.role}`}>{ROLE_LABEL[session.role]}</span>
            </div>
            <details className="admin-row">
              <summary className="list-row"><span className="list-main">What you can do</span><span className="list-value">{permissionsFor(session.role).length} permissions</span><IconChevron className="chev disclosure" /></summary>
              <div className="row wrap" style={{ gap: 6, padding: '2px 16px 16px' }}>
                {permissionsFor(session.role).map((perm) => <span key={perm} className="badge long">{PERMISSIONS[perm].label}</span>)}
              </div>
            </details>
            <SignOutForm className="list-row">
              <button className="btn plain" style={{ marginLeft: -8, color: 'var(--bad)' }}><IconLogout /> Sign out</button>
            </SignOutForm>
          </Section>

          <Section title="Manage" n={2}>
            {more.map((m) => (
              <FastLink key={m.href} href={m.href} className="list-row indent">
                <span className="tile">{m.icon}</span>
                <span className="list-main"><strong>{m.label}</strong><span className="footnote">{m.about}</span></span>
                <IconChevron className="chev" />
              </FastLink>
            ))}
          </Section>

          <Section title="Privacy mode" n={3} footer="Emails, names, Entra ids and IP addresses are replaced with *** on the server before the page is sent, so they never reach the browser or a screen recording. A user’s random id stays in the link to their page. Turning it off needs the editor role and is audited.">
            <Row label="Status">{session.privacy ? <span className="badge good"><IconCheck /> On</span> : <span className="badge warn"><IconWarning /> Off</span>}</Row>
            <Row label="Locked">{config.forcePrivacyMode ? 'By server (FORCE_PRIVACY_MODE)' : session.privacyLocked ? 'Viewers can’t turn it off' : 'No'}</Row>
          </Section>

          <Section title="Single sign-on (Microsoft Entra ID)" n={4}>
            <Row label="OIDC"><Ok ok={entra.configured} /></Row>
            <Row label="Tenant ID"><span className="mono"><Sensitive value={entra.tenantId} kind="id" privacy={p} fallback="—" /></span></Row>
            <Row label="Client ID"><span className="mono"><Sensitive value={entra.clientId} kind="id" privacy={p} fallback="—" /></span></Row>
            <Row label="Redirect URI"><span className="mono">{entra.redirectUri}</span></Row>
            <Row label="Sign-in policy">{config.allowJit ? 'Anyone in the tenant (role from groups)' : 'SCIM-provisioned admins only'}</Row>
            <Row label="Bootstrap owners">{config.bootstrapOwners.length}</Row>
          </Section>
        </div>

        <div className="stack" style={{ gap: 26 }}>
          <Section
            title="World Guide backend" n={2}
            footer={session.demoData
              ? 'Everything here is made-up demo data, so the console never asks the backend. The real thing goes into an empty database, see docs/SETUP.md.'
              : connected
              ? 'Pulls what’s new from the adminApi Cloud Function. Schedule GET /api/cron/sync to keep it fresh.'
              : 'Set WORLD_GUIDE_ADMIN_API_URL and WORLD_GUIDE_ADMIN_API_KEY to pull World Guide’s data, see docs/SETUP.md.'}
          >
            <Row label="adminApi">{session.demoData ? <span className="badge">Not used for demo data</span> : <Ok ok={connected} yes="Connected" />}</Row>
            {/* Without a backend and without a sync ever, ten lines of "never synced" would say nothing. */}
            {(connected || sync.some((s) => s.last_ok_at) ? STREAM_NAMES : []).map((stream) => {
              const s = sync.find((x) => x.stream === stream);
              return (
                <Row key={stream} label={STREAMS[stream].label}>
                  {s?.last_error === NOT_DEPLOYED
                    ? <span className="badge warn" title={s.last_error}><IconWarning /> Not in the live backend yet</span>
                    : s?.last_error ? <span className="badge bad" title={session.mask(s.last_error, 'message')}><IconWarning /> Error</span>
                    : s?.last_ok_at ? <span className="num">{num(s.rows_total)} · {ago(s.last_ok_at)}</span> : 'never synced'}
                </Row>
              );
            })}
            <div className="list-row">
              {session.can('sync:run') ? <SyncButton configured={connected} /> : <Locked text="Editors can run a sync." />}
            </div>
          </Section>

          <Section title="SCIM provisioning" n={3} footer="Supports Users and Groups (create, update, PATCH, deactivate, delete) with userName, externalId and displayName filters. See docs/SCIM.md.">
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
              {canTokens ? <CreateTokenForm /> : <Locked text="Only owners can see and manage SCIM tokens." />}
            </div>
          </Section>
        </div>
      </div>
    </>
  );
}
