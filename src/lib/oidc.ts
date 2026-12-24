import 'server-only';
import * as client from 'openid-client';
import { cookies } from 'next/headers';
import { config } from './config';
import { hmac, safeEqual } from './crypto';

const STATE_COOKIE = 'wga_oidc';
const STATE_TTL_S = 10 * 60;

let discovered: Promise<client.Configuration> | null = null;

function entraConfig(): Promise<client.Configuration> {
  const e = config.entra;
  if (!e.configured) throw new Error('Entra ID is not configured (ENTRA_TENANT_ID / ENTRA_CLIENT_ID / ENTRA_CLIENT_SECRET)');
  // Discovery document is cached for the life of the process.
  discovered ??= client.discovery(new URL(e.issuer), e.clientId, e.clientSecret).catch((err) => {
    discovered = null;
    throw err;
  });
  return discovered;
}

interface PendingLogin {
  verifier: string;
  state: string;
  nonce: string;
  returnTo: string;
  exp: number;
}

function seal(value: PendingLogin) {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${body}.${hmac(config.sessionSecret, body)}`;
}

function unseal(raw: string | undefined): PendingLogin | null {
  if (!raw) return null;
  const [body, sig] = raw.split('.');
  if (!body || !sig || !safeEqual(sig, hmac(config.sessionSecret, body))) return null;
  const value = JSON.parse(Buffer.from(body, 'base64url').toString()) as PendingLogin;
  return value.exp > Date.now() ? value : null;
}

/**
 * Where to go after signing in: a page of this console, whatever the link said. Browsers read "/\\" and
 * "/<tab>/" as "//", the start of another site's address, so what counts is where it leads in the end.
 */
export function returnAddress(to: string): string {
  const home = new URL('/', config.appUrl);
  const url = URL.parse(to, home);
  return (url?.origin === home.origin ? url : home).href;
}

/** Builds the Entra authorize URL (auth code + PKCE S256 + state + nonce) and stores the secrets in a signed cookie. */
export async function beginLogin(returnTo = '/'): Promise<URL> {
  const cfg = await entraConfig();
  const verifier = client.randomPKCECodeVerifier();
  const pending: PendingLogin = {
    verifier,
    state: client.randomState(),
    nonce: client.randomNonce(),
    returnTo: returnAddress(returnTo),
    exp: Date.now() + STATE_TTL_S * 1000,
  };
  (await cookies()).set(STATE_COOKIE, seal(pending), {
    httpOnly: true,
    secure: config.secureCookies,
    sameSite: 'lax', // must survive the top-level redirect back from login.microsoftonline.com
    path: '/auth',
    maxAge: STATE_TTL_S,
  });
  return client.buildAuthorizationUrl(cfg, {
    redirect_uri: config.entra.redirectUri,
    scope: 'openid profile email',
    response_mode: 'query',
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
    state: pending.state,
    nonce: pending.nonce,
    prompt: 'select_account',
  });
}

export interface VerifiedIdentity {
  tenantId: string;
  objectId: string;
  email: string | null;
  name: string | null;
  /** In full, and on this console (returnAddress). */
  returnTo: string;
}

/** Exchanges the code and validates the ID token (signature, issuer, audience, expiry, nonce). */
export async function completeLogin(callbackUrl: URL): Promise<VerifiedIdentity> {
  const jar = await cookies();
  const pending = unseal(jar.get(STATE_COOKIE)?.value);
  jar.delete({ name: STATE_COOKIE, path: '/auth' });
  if (!pending) throw new Error('Sign-in expired or was started in another browser. Please try again.');

  const cfg = await entraConfig();
  // Rebuild the URL on APP_URL so it matches the registered redirect URI behind proxies.
  const url = new URL(`${config.entra.redirectUri}${callbackUrl.search}`);
  const tokens = await client.authorizationCodeGrant(cfg, url, {
    pkceCodeVerifier: pending.verifier,
    expectedState: pending.state,
    expectedNonce: pending.nonce,
    idTokenExpected: true,
  });
  const claims = tokens.claims();
  if (!claims) throw new Error('No ID token returned');
  const tid = String(claims.tid ?? '');
  const oid = String(claims.oid ?? '');
  if (tid !== config.entra.tenantId) throw new Error('Token is from an unexpected tenant');
  if (!oid) throw new Error('Token has no oid claim');
  // Match people on the UPN (preferred_username), never on the `email` claim. In Entra, `email` is the
  // user's mail attribute, which anyone allowed to edit users can set to any address, and attacks on
  // apps that trusted it ("nOAuth") let one account sign in as another. The UPN must sit on one of the
  // tenant's verified domains. After the first sign-in the account is matched on tid:oid only.
  const upn = claims.preferred_username;
  const email = typeof upn === 'string' && upn.includes('@') ? upn : null;
  return { tenantId: tid, objectId: oid, email, name: (claims.name as string | undefined) ?? null, returnTo: pending.returnTo };
}
