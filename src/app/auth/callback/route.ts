import { NextResponse, type NextRequest } from 'next/server';
import { completeLogin } from '@/lib/oidc';
import { signInWithIdentity } from '@/lib/signin';
import { createSession } from '@/lib/session';
import { config } from '@/lib/config';
import { recordAudit } from '@/lib/audit';
import { metaFromHeaders } from '@/lib/request';

export async function GET(req: NextRequest) {
  const meta = metaFromHeaders(req.headers);
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, config.appUrl));
  if (req.nextUrl.searchParams.get('error')) {
    await recordAudit({ actorType: 'system', action: 'auth.login', outcome: 'failure', ip: meta.ip, userAgent: meta.userAgent,
      details: { method: 'entra_oidc', error: req.nextUrl.searchParams.get('error'), description: req.nextUrl.searchParams.get('error_description')?.slice(0, 300) } });
    return fail('sso_failed');
  }
  let identity;
  try {
    identity = await completeLogin(req.nextUrl);
  } catch (err) {
    await recordAudit({ actorType: 'system', action: 'auth.login', outcome: 'failure', ip: meta.ip, userAgent: meta.userAgent,
      details: { method: 'entra_oidc', error: (err as Error).message.slice(0, 300) } });
    return fail('sso_failed');
  }
  const result = await signInWithIdentity(identity, { bootstrapOwners: config.bootstrapOwners, allowJit: config.allowJit }, meta);
  if (!result.ok) return fail(result.reason);
  await createSession(result.admin.id);
  return NextResponse.redirect(new URL(identity.returnTo, config.appUrl));
}
