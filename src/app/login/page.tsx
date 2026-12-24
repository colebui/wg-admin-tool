import { redirect } from 'next/navigation';
import { config } from '@/lib/config';
import { demoSignInOpen } from '@/lib/demo-login';
import { getSession } from '@/lib/session';
import { demoSignIn } from '../actions';
import { ForgetConsole } from '@/components/ConsoleMemory';
import { PublicDemoBanner } from '@/components/PublicDemoBanner';
import { BrandMark, IconMicrosoft, IconWarning, IconChevron } from '@/components/Icons';

export const metadata = { title: 'Sign in' };

const ERRORS: Record<string, string> = {
  not_provisioned: 'Your account hasn’t been provisioned for this console. Ask an owner to add you to an Entra group assigned to the app.',
  inactive: 'Your account is deactivated in Entra ID.',
  no_role: 'You’re signed in, but none of your groups grant a console role yet.',
  sso_failed: 'Sign-in with Microsoft didn’t complete. Please try again.',
  sso_not_configured: 'Entra ID isn’t configured on this server yet. See docs/ENTRA-SETUP.md.',
  demo_disabled: 'Demo sign-in only works on a database filled with demo data. Sign in with Microsoft instead.',
  rate_limited: 'Too many sign-ins from your network. Wait a minute and try again.',
  no_demo_data: 'No demo admins found. Run `npm run db:seed` first.',
};

const PERSONAS = [
  { role: 'owner', name: 'Avery Chen', blurb: 'Everything, including roles and SCIM tokens' },
  { role: 'editor', name: 'Jordan Patel', blurb: 'Budgets, trial resets, audit log, unmasking' },
  { role: 'viewer', name: 'Sam Rivera', blurb: 'Read-only, always masked' },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (await getSession()) redirect('/');
  const [{ error }, personas] = await Promise.all([searchParams, demoSignInOpen()]);
  const message = error && Object.hasOwn(ERRORS, error) ? ERRORS[error] : null;
  return (
    <main className="auth" data-intro="">
      <ForgetConsole />
      <div className="auth-card enter">
        <div className="auth-icon"><BrandMark /></div>
        <div>
          <h1 className="title-2">World Guide Admin</h1>
          <p className="subhead" style={{ marginTop: 6 }}>Sign in with your work account to manage spend, users and access.</p>
        </div>
        <PublicDemoBanner />
        {message ? <div className="notice bad" role="alert" style={{ textAlign: 'left' }}><IconWarning /><span>{message}</span></div> : null}
        <a className={`btn large block ${config.entra.configured ? 'primary' : ''}`} href="/auth/login" aria-disabled={!config.entra.configured}>
          <IconMicrosoft width={18} height={18} /> Sign in with Microsoft
        </a>
        {!config.entra.configured ? (
          <p className="footnote">{config.publicDemo ? 'Microsoft sign-in is turned off in this demo.' : 'Entra ID isn’t configured yet. See docs/ENTRA-SETUP.md.'}</p>
        ) : config.publicDemo ? (
          <p className="footnote">Microsoft sign-in is for the console’s own Entra tenant. Visitors: use a demo role below.</p>
        ) : null}
        {personas ? (
          <>
            <div className="divider">or explore the demo as</div>
            <form action={demoSignIn} className="stack" style={{ gap: 8 }}>
              {PERSONAS.map((p, i) => (
                <button key={p.role} className="persona enter" style={{ ['--i' as string]: i + 2 }} name="role" value={p.role}>
                  <span className={`badge ${p.role}`} style={{ width: 62, justifyContent: 'center' }}>{p.role[0]!.toUpperCase() + p.role.slice(1)}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ display: 'block', fontWeight: 600 }}>{p.name}</strong>
                    <span className="footnote">{p.blurb}</span>
                  </span>
                  <IconChevron width={14} height={14} style={{ color: 'var(--faint)' }} />
                </button>
              ))}
            </form>
          </>
        ) : null}
      </div>
    </main>
  );
}
