import { one, query, type Queryable } from './db';
import { randomToken, sha256 } from './crypto';

export type TokenKind = 'scim';

export interface TokenRow {
  id: string;
  kind: TokenKind;
  name: string;
  prefix: string;
  created_by: string | null;
  created_by_name: string | null;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

/** Returns the plaintext token exactly once; only its SHA-256 is stored. */
export async function createToken(kind: TokenKind, name: string, createdBy: string | null, db?: Queryable) {
  const token = `${kind}_${randomToken(32)}`;
  const row = await one<{ id: string; prefix: string }>(
    `insert into api_tokens (kind, name, token_hash, prefix, created_by) values ($1,$2,$3,$4,$5) returning id, prefix`,
    [kind, name, sha256(token), token.slice(0, kind.length + 5), createdBy],
    db,
  );
  return { token, id: row!.id, prefix: row!.prefix };
}

export async function verifyToken(kind: TokenKind, raw: string | null | undefined) {
  if (!raw) return null;
  // Hash lookup: the comparison happens on a digest, so timing does not leak the token.
  const row = await one<{ id: string; name: string }>(
    `update api_tokens set last_used_at = now()
      where token_hash = $1 and kind = $2 and revoked_at is null
      returning id, name`,
    [sha256(raw), kind],
  );
  return row ?? null;
}

export async function listTokens(kind: TokenKind) {
  return query<TokenRow>(
    `select t.*, coalesce(a.display_name, a.user_name) as created_by_name
       from api_tokens t left join admins a on a.id = t.created_by
      where t.kind = $1 order by t.revoked_at nulls first, t.created_at desc`,
    [kind],
  );
}

export async function revokeToken(id: string, db?: Queryable) {
  return one<{ id: string; name: string }>(
    'update api_tokens set revoked_at = now() where id = $1 and revoked_at is null returning id, name',
    [id],
    db,
  );
}

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m?.[1]?.trim() ?? null;
}
