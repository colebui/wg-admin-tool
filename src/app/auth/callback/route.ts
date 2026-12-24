import { NextResponse, type NextRequest } from 'next/server';
import { completeLogin } from '@/lib/oidc';
import { signInWithIdentity } from '@/lib/signin';
import { createSession } from '@/lib/session';
import { config } from '@/lib/config';
import { recordAudit } from '@/lib/audit';
import { metaFromHeaders } from '@/lib/request';
import { allowRequest } from '@/lib/rate-limit';

export async function GET(req: NextRequest) {
  const meta = metaFromHeaders(req.headers);
  const fail = (code: string) => NextResponse.redirect(new URL(`/login?error=${code}`, config.appUrl));
  // Anyone can open this address, with any words in it. In the public demo only so many are written down.
  const failed = async (error: string, description?: string) => {
    if (await allowRequest('signIn', req.headers)) {
      await recordAudit({ actorType: 'system', action: 'auth.login', outcome: 'failure', ip: meta.ip, userAgent: meta.userAgent,
        details: { method: 'entra_oidc', error: error.slice(0, 300), description: description?.slice(0, 300) } });
    }
    return fail('sso_failed');
  };
  const refused = req.nextUrl.searchParams.get('error');
  if (refused) return failed(refused, req.nextUrl.searchParams.get('error_description') ?? undefined);
  let identity;
  try {
    identity = await completeLogin(req.nextUrl);
  } catch (err) {
    return failed((err as Error).message);
  }
  const result = await signInWithIdentity(identity, { bootstrapOwners: config.bootstrapOwners, allowJit: config.allowJit }, meta);
  if (!result.ok) return fail(result.reason);
  await createSession(result.admin.id);
  return NextResponse.redirect(identity.returnTo);
}
