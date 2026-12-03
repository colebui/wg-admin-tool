import { headers } from 'next/headers';
import { config } from './config';

export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
}

export function metaFromHeaders(h: Headers): RequestMeta {
  const fwd = h.get('x-forwarded-for');
  return {
    // The public demo doesn't keep visitors' IP addresses.
    ip: config.publicDemo ? null : fwd?.split(',')[0]?.trim() || h.get('x-real-ip') || null,
    userAgent: h.get('user-agent')?.slice(0, 300) ?? null,
  };
}

export async function requestMeta(): Promise<RequestMeta> {
  return metaFromHeaders(await headers());
}
