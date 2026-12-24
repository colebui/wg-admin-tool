# Security notes

What the console protects, how, and what's left for a production deployment.

## Authentication

| Control | Implementation |
|---|---|
| SSO | Entra ID OIDC, authorization code + PKCE (S256), `state`, `nonce`, single-tenant issuer, `tid` check |
| Account linking | `tid:oid` subject stored on first sign-in; later sign-ins match the subject only, so a second Entra user with the same email can't take over the account |
| No email-claim trust | The token's `email` claim is never used: first-time matching and `BOOTSTRAP_OWNER_EMAILS` use the UPN (`preferred_username`), which must be on a tenant-verified domain. Blocks the "nOAuth" Microsoft email spoof |
| Provisioning gate | Only SCIM-provisioned admins (or `BOOTSTRAP_OWNER_EMAILS`) can sign in, unless `ALLOW_JIT_SIGNIN=true` |
| Sessions | 256-bit random token in an http-only, SameSite=Lax cookie (`Secure` on HTTPS); only its SHA-256 is stored; 12h absolute, 1h idle |
| Revocation | SCIM deactivation, role removal and "Sign out everywhere" delete sessions; every request re-checks active + role |
| Demo login | Only when `DEMO_LOGIN=true`; signs in as seeded fictional personas. Turn it off anywhere real data lives |

## Authorization

- One permission matrix (`src/lib/rbac.ts`); every page, server action and route handler calls
  `requirePagePermission` / `requirePermission` / `session.can` with a named permission.
- UI hides what you can't do, but the server is the enforcement point. Denials are audited.
- E2E tests check that a viewer can't open the audit log and sees masked data only.

## Privacy mode

- On by default for every new session. Viewers can't turn it off; `FORCE_PRIVACY_MODE=true`
  locks it on for everyone (use while recording).
- Masking runs on the server, so masked values are never in the HTML, RSC payload, CSV export
  or audit detail views. The e2e test scans served HTML for any full email address.
- While masked, user search matches uids only (searching names or emails would let someone
  confirm who uses the app).
- Turning privacy off, viewing an individual user and exporting are all audited.

## Machine credentials

- SCIM tokens: 256-bit random, shown once, stored as SHA-256, revocable, `last_used_at` tracked.
- `WORLD_GUIDE_ADMIN_API_KEY` and `CRON_SECRET` live only in server environment variables.
- `CRON_SECRET` is compared in constant time.

## Web hardening

- Security headers: `X-Frame-Options: DENY`, `nosniff`, strict referrer policy, HSTS, permissions policy.
- Server actions get Next.js's built-in origin check (CSRF); state-changing routes are POST only.
- All SQL is parameterised. SCIM filters are parsed into a whitelist of columns, never interpolated.
- CSV export quotes every cell and neutralises formula injection (`=`, `+`, `-`, `@`).
- OIDC `returnTo` only accepts same-site paths (no open redirect).

## Audit integrity

Append-only (triggers block UPDATE/DELETE/TRUNCATE) and hash-chained (see ARCHITECTURE.md).
Verification is one click and is itself audited.

## This repository is public

- No secrets are committed: `.env` is gitignored and `.env.example` holds placeholders only.
- Seed data is entirely fictional (names, emails on `.example` domains, random uids).
- Don't paste real tenant ids, client secrets, SCIM tokens or World Guide user data into issues,
  screenshots or commits. Record demos with privacy mode on.

## Before production

- Put the app behind HTTPS only and set `APP_URL` to the https origin.
- `DEMO_LOGIN=false`, a strong `SESSION_SECRET`, rotate the Entra client secret before it expires.
- Consider Entra **Conditional Access** (MFA, compliant device) on the app registration.
- Rate-limit `/scim/v2` and `/auth/*` at the edge.
- Ship `audit_log` to write-once storage; restrict database superuser access.
- Add a Content-Security-Policy with nonces.
