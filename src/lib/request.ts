import { headers } from 'next/headers';
import { config } from './config';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

/** The caller's IP as the host's proxy reports it (Vercel overwrites x-forwarded-for, so it can't be spoofed there). */
export function clientIp(h: Headers): string | null {
  return h.get('x-forwarded-for')?.split(',')[0]?.trim() || h.get('x-real-ip') || null;
}

export function metaFromHeaders(h: Headers): RequestMeta {
  return {
    // The public demo doesn't keep visitors' IP addresses.
    ip: config.publicDemo ? null : clientIp(h),
    userAgent: h.get('user-agent')?.slice(0, 300) ?? null,
  };
}

export async function requestMeta(): Promise<RequestMeta> {
  return metaFromHeaders(await headers());
}
