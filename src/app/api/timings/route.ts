import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { allowRequest } from '@/lib/rate-limit';
import { insertPageTimings, parsePageTimings } from '@/lib/speed';

/** Where open pages report how long they took (components/SpeedMeter.tsx). Page pattern and time only: not who. */
export async function POST(req: NextRequest) {
  if (!(await getSession())) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  if (!(await allowRequest('timing'))) return NextResponse.json({ error: 'rate_limited' }, { status: 429 });
  const body = await req.json().catch(() => null);
  await insertPageTimings(parsePageTimings(body));
  return new NextResponse(null, { status: 204 });
}
