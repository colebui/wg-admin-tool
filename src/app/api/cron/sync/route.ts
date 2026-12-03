import { NextResponse, type NextRequest } from 'next/server';
import { config } from '@/lib/config';
import { safeEqual } from '@/lib/crypto';
import { WorldGuideApi, syncWorldGuide } from '@/lib/worldguide';

/** For a scheduler (Vercel Cron, GitHub Actions, Cloud Scheduler): `Authorization: Bearer $CRON_SECRET`. */
export async function GET(req: NextRequest) {
  const secret = config.cronSecret;
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  if (!secret || !safeEqual(given, secret)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const api = WorldGuideApi.fromEnv();
  if (!api) return NextResponse.json({ error: 'world_guide_not_configured' }, { status: 503 });
  const result = await syncWorldGuide(api, { actorType: 'system', actorName: 'scheduled sync' });
  return NextResponse.json(result, { status: result.error ? 502 : 200 });
}
export const dynamic = 'force-dynamic';
