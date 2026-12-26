// Privacy mode. Masking happens on the server before HTML is rendered, so unmasked values
// never reach the browser while privacy mode is on (no CSS blur that can be inspected away).

import { first } from './text';

export const MASK = '***';

/** `message` is a longer text that may mention someone. Only what tells who or where is masked in it. */
export type MaskKind = 'email' | 'name' | 'id' | 'ip' | 'secret' | 'text' | 'message';

export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return MASK;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  const dot = domain.lastIndexOf('.');
  const tld = dot >= 0 ? domain.slice(dot) : '';
  return `${first(local, Math.min(2, local.length - 1) || 1)}${MASK}@${MASK}${tld}`;
}

export function maskName(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => `${first(part)}${MASK}`)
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

/** What tells who, or where someone was, inside an error, a request's address or a message from Microsoft. */
const TELLING: [RegExp, (found: string) => string][] = [
  // An apostrophe between two letters belongs to an address (o'brien@), one around it doesn't. There are never more
  // than 64 characters before the @, and without that limit a long text without spaces would hold up the page.
  [/(?:[^\s"'<>(){}[\],;:/\\]|\b'\b){1,64}(?:@|%40)[^\s"'<>(){}[\],;:/\\]+/gi, maskEmail],
  [/\b\d{1,3}(?:\.\d{1,3}){3}\b/g, maskIp],
  // The newer kind (IPv6) has eight parts, or two colons in a row where it leaves out zeros. A port may come after it.
  // The time in a text, such as 10:27:45, has neither.
  [/(?<![\w:])(?=:{0,2}[\da-f])(?:(?:[\da-f]{1,4}:){7}[\da-f]{1,4}|(?:[\da-f]{1,4}(?::[\da-f]{1,4}){0,6})?::(?:[\da-f]{1,4}(?::[\da-f]{1,4}){0,6})?)(?::\d{1,5})?(?![\w:])/gi, maskIp],
  // /users/<id>, documents/places/<id>. Where it says {uid} or [uid], there is nobody to hide.
  [/(?<=\b(?:users|places)\/)[^\s"'<>{}[\]/?#]+/g, maskId],
  // A recording is named after its place: audio%2F<id>.mp3. Not every id starts with ChIJ, and some hold a street address.
  [/(?<=\baudio(?:\/|%2F))[\w-]{15,}/gi, maskId],
  // Wikipedia's /page/summary/<title>. A title names the place as well. Newer backends leave it out themselves.
  [/(?<=\/page\/[\w-]+\/)[^\s"<>{}]+/g, () => MASK],
  // Firebase's ids for people have 28 letters and digits, Google's for places start with ChIJ, Microsoft's are GUIDs.
  // In an address, one can come right after an escaped character: place%3DChIJ...
  [/(?:(?<![a-z\d])|(?<=%[\da-f]{2}))(?:[a-z\d]{28}|ChIJ[\w-]{10,}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(?![a-z\d])/gi, maskId],
];

function maskMessage(text: string): string {
  return TELLING.reduce((t, [found, hide]) => t.replace(found, (what) => hide(what)), text).toWellFormed();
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
    case 'message':
      return maskMessage(value);
  }
}

/** Builds a masker bound to the viewer's privacy setting. */
export function masker(privacy: boolean) {
  return (value: string | null | undefined, kind: MaskKind) =>
    privacy ? mask(value, kind) : (value ?? '');
}

export type Masker = ReturnType<typeof masker>;

/** What a text inside free-form JSON is, by its key. Any other text counts as a message. */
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

/** What someone did for one person. Why they did is about that person. */
const ABOUT_A_PERSON = /(^|\.)(trial\.reset|limit\.update)$|^tokens\./;

/**
 * An audit entry's details. Why a free trial was reset or a limit changed is hidden along with the person. What gives
 * how many points in the risk score is as well: in a recording, it would tell everyone how to stay below them.
 */
export function maskDetails(action: string, details: Record<string, unknown>, privacy: boolean): Record<string, unknown> {
  const masked = maskJson(details, privacy) as Record<string, unknown>;
  const hidden = action === 'risk.rules' ? 'rules' : ABOUT_A_PERSON.test(action) ? 'reason' : null;
  return privacy && hidden && masked[hidden] ? { ...masked, [hidden]: MASK } : masked;
}

/** Masks every text in a value from outside: audit details, the attributes of a trace, or a single message. */
export function maskJson(value: unknown, privacy: boolean, kind: MaskKind = 'message'): unknown {
  if (!privacy) return value;
  if (typeof value === 'string') return mask(value, kind);
  if (Array.isArray(value)) return value.map((v) => maskJson(v, privacy, kind));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskJson(v, privacy, Object.hasOwn(SENSITIVE_KEYS, k) ? SENSITIVE_KEYS[k] : kind)]));
  }
  return value;
}
