import { NextResponse, type NextRequest } from 'next/server';

// Cheap first gate: no session cookie → straight to /login. The real check (session row, expiry,
// active admin, role) happens server-side in every page, action and route handler.
export function proxy(req: NextRequest) {
  if (!req.cookies.has('wga_session')) {
    const url = new URL('/login', req.url);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!login|forbidden|auth/|scim/|api/|_next/|favicon|icon).*)'],
};
