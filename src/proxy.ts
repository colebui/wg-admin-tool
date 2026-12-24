import { NextResponse, type NextRequest } from 'next/server';

/** Pages people see before they have a session. */
const OPEN = new Set(['/login', '/forbidden']);

const decodes = (path: string) => {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * Runs before every page.
 *
 * 1. A cheap first gate: no session cookie means straight to /login. The real check (session row, expiry,
 *    active admin, role) happens server-side in every page, action and route handler.
 * 2. A Content-Security-Policy with a new nonce per request. Only scripts this server put in the page can
 *    run, so markup that slipped in from synced data couldn't do anything, and nothing can be sent elsewhere.
 */
export function proxy(req: NextRequest) {
  // Next.js answers an address with broken encoding ("/users/%E0%A4") with a 500. It is the visitor's mistake, not ours.
  if (!decodes(req.nextUrl.pathname)) return new NextResponse('Bad request', { status: 400 });
  if (!OPEN.has(req.nextUrl.pathname) && !req.cookies.has('wga_session')) return NextResponse.redirect(new URL('/login', req.url));

  const nonce = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64');
  const dev = process.env.NODE_ENV === 'development';
  const csp = [
    `default-src 'none'`,
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? ` 'unsafe-eval'` : ''}`,
    `style-src 'self' 'unsafe-inline'`, // widths and series colors are inline styles
    `img-src 'self' data:`,
    `font-src 'self'`,
    `connect-src 'self'`,
    `manifest-src 'self'`,
    `form-action 'self'`,
    `base-uri 'none'`,
    `frame-ancestors 'none'`,
  ].join('; ');

  const headers = new Headers(req.headers);
  headers.set('content-security-policy', csp); // where Next.js looks for the nonce to put on its own scripts
  const res = NextResponse.next({ request: { headers } });
  res.headers.set('content-security-policy', csp);
  return res;
}

export const config = {
  matcher: ['/((?!auth/|scim/|api/|_next/|favicon|icon).*)'],
};
