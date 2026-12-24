import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { search } from '@/lib/search';
import { allowRequest } from '@/lib/rate-limit';

/**
 * Results for the search panel. Same permissions and masking as the pages they lead to. The words come in
 * the body, because an address ends up in access logs and people search for names and emails.
 */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  if (!(await allowRequest('search'))) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  const body: unknown = await req.json().catch(() => null);
  const q = (body as { q?: unknown } | null)?.q;
  const groups = await search(session, typeof q === 'string' ? q : '');
  return NextResponse.json({ groups }, { headers: { 'cache-control': 'no-store' } });
}
