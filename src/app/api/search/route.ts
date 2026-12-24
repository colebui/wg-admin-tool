import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { search } from '@/lib/search';

/** Results for the search panel. Same permissions and masking as the pages they lead to. */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  const groups = await search(session, req.nextUrl.searchParams.get('q') ?? '');
  return NextResponse.json({ groups }, { headers: { 'cache-control': 'no-store' } });
}
