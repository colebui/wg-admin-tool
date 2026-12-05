import { NextResponse, type NextRequest } from 'next/server';
import { beginLogin } from '@/lib/oidc';
import { config } from '@/lib/config';
import { allowRequest } from '@/lib/rate-limit';

export async function GET(req: NextRequest) {
  if (!config.entra.configured) return NextResponse.redirect(new URL('/login?error=sso_not_configured', config.appUrl));
  if (!(await allowRequest('signIn', req.headers))) return NextResponse.redirect(new URL('/login?error=rate_limited', config.appUrl));
  const url = await beginLogin(req.nextUrl.searchParams.get('returnTo') ?? '/');
  return NextResponse.redirect(url);
}
