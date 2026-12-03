import { NextResponse, type NextRequest } from 'next/server';
import { beginLogin } from '@/lib/oidc';
import { config } from '@/lib/config';

export async function GET(req: NextRequest) {
  if (!config.entra.configured) return NextResponse.redirect(new URL('/login?error=sso_not_configured', config.appUrl));
  const url = await beginLogin(req.nextUrl.searchParams.get('returnTo') ?? '/');
  return NextResponse.redirect(url);
}
