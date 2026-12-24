import { NextResponse, type NextRequest } from 'next/server';
import { getSession } from '@/lib/session';
import { config } from '@/lib/config';
import { insertPageTimings, parsePageTimings } from '@/lib/speed';

/** Where open pages report how long they took (components/SpeedMeter.tsx). Page pattern and time only: not who. */
export async function POST(req: NextRequest) {
  if (!(await getSession())) return NextResponse.json({ error: 'unauthenticated' }, { status: 401 });
  // In the public demo anyone could send made-up times, and everyone would see them.
  if (config.publicDemo) return new NextResponse(null, { status: 204 });
  const body = await req.json().catch(() => null);
  await insertPageTimings(parsePageTimings(body));
  return new NextResponse(null, { status: 204 });
}
