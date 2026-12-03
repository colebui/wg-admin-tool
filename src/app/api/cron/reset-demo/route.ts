import { NextResponse, type NextRequest } from 'next/server';
import { config } from '@/lib/config';
import { safeEqual } from '@/lib/crypto';
import { resetPublicDemo } from '@/lib/demo-reset';

/**
 * Nightly reset for the public demo (Vercel Cron sends `Authorization: Bearer $CRON_SECRET`).
 * Does nothing unless PUBLIC_DEMO=true, so it can never wipe a database with real data.
 */
export async function GET(req: NextRequest) {
  if (!config.publicDemo) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const secret = config.cronSecret;
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!secret || !safeEqual(given, secret)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return NextResponse.json(await resetPublicDemo());
}
export const dynamic = 'force-dynamic';
export const maxDuration = 60;
