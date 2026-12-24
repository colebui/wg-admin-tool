// Privacy mode. Masking happens on the server before HTML is rendered, so unmasked values
// never reach the browser while privacy mode is on (no CSS blur that can be inspected away).

export const MASK = '***';

export type MaskKind = 'email' | 'name' | 'id' | 'ip' | 'secret' | 'text';

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return MASK;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = dot >= 0 ? domain.slice(dot) : '';
  return `${local.slice(0, Math.min(2, local.length - 1) || 1)}${MASK}@${MASK}${tld}`;
}

export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => `${part[0]}${MASK}`)
    .join(' ');
}

/** Keeps the last 4 characters so rows stay distinguishable in a recording. */
export function maskId(id: string): string {
  return id.length <= 6 ? MASK : `${MASK}${id.slice(-4)}`;
}

export function maskIp(ip: string): string {
  if (ip.includes('.')) {
    const parts = ip.split('.');
    return [...parts.slice(0, -1).map(() => MASK), parts.at(-1)].join('.');
  }
  if (ip.includes(':')) return `${MASK}:${ip.split(':').filter(Boolean).at(-1) ?? ''}`;
  return MASK;
}

export function mask(value: string | null | undefined, kind: MaskKind): string {
  if (value === null || value === undefined || value === '') return '';
  switch (kind) {
    case 'email':
      return maskEmail(value);
    case 'name':
      return maskName(value);
    case 'id':
      return maskId(value);
    case 'ip':
      return maskIp(value);
    case 'secret':
    case 'text':
      return MASK;
  }
}

/** Builds a masker bound to the viewer's privacy setting. */
export function masker(privacy: boolean) {
  return (value: string | null | undefined, kind: MaskKind) =>
    privacy ? mask(value, kind) : (value ?? '');
}

export type Masker = ReturnType<typeof masker>;

/** Deep-masks known sensitive keys inside free-form JSON (audit details). */
const SENSITIVE_KEYS: Record<string, MaskKind> = {
  email: 'email',
  userName: 'email',
  user_name: 'email',
  actorEmail: 'email',
  displayName: 'name',
  display_name: 'name',
  givenName: 'name',
  familyName: 'name',
  name: 'name',
  uid: 'id',
  targetUid: 'id',
  externalId: 'id',
  external_id: 'id',
  oid: 'id',
  tid: 'id',
  ip: 'ip',
  // OpenTelemetry span attributes (World Guide traces). A place id next to a uid says where someone was.
  'user.id': 'id',
  'enduser.id': 'id',
  'wg.place_id': 'id',
  placeId: 'id',
  place_id: 'id',
  token: 'secret',
  prefix: 'secret',
  // What someone searched the log for before exporting it.
  q: 'text',
};

/** An audit entry's details. Why a free trial was reset is about that person, so it is hidden along with them. */
export function maskDetails(action: string, details: Record<string, unknown>, privacy: boolean): Record<string, unknown> {
  const masked = maskJson(details, privacy) as Record<string, unknown>;
  return privacy && action.endsWith('trial.reset') && masked.reason ? { ...masked, reason: MASK } : masked;
}

export function maskJson(value: unknown, privacy: boolean): unknown {
  if (!privacy) return value;
  if (Array.isArray(value)) return value.map((v) => maskJson(v, privacy));
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => {
        const kind = SENSITIVE_KEYS[k];
        if (kind && typeof v === 'string') return [k, mask(v, kind)];
        if (typeof v === 'string' && v.includes('@') && /\S+@\S+\.\S+/.test(v)) return [k, mask(v, 'email')];
        return [k, maskJson(v, privacy)];
      }),
    );
  }
  return value;
}

/**
 * Masks what a URL path says about the place when privacy mode is on: Google's id (/v1/places/ChIJ...),
 * and the title of a Wikipedia article, which the backend kept until release 2.1.0.
 */
export function maskPlacePath(path: string, privacy: boolean): string {
  if (!privacy) return path;
  return path.replace(/(\/places\/)([^/?]+)/, (_, pre: string, id: string) => `${pre}${maskId(id)}`).replace(/(\/media-list\/)(?!\{title\}).+/, `$1${MASK}`);
}
