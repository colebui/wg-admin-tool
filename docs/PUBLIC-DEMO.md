# Public demo deployment

How the console runs as a free, public showcase that anyone can open, while staying safe to leave
on the internet. Hosting is **Vercel (Hobby, free)** with **Neon Postgres (free tier)**. No custom
domain is needed; Vercel gives you `https://<project>.vercel.app`.

## What visitors get, and what they can't reach

Setting `PUBLIC_DEMO=true` turns a deployment into the showcase:

| Area | In the public demo |
|---|---|
| Data | Only the fictional seed dataset (`.example` domains). The World Guide backend is switched off even if its variables are set, so the real admin API key never belongs on this deployment |
| Visitor sign-in | Owner, Editor and Viewer persona buttons |
| Microsoft sign-in | The **Sign in with Microsoft** button stays and works, but only for accounts in your own Entra tenant **and** listed in `BOOTSTRAP_OWNER_EMAILS`. `ALLOW_JIT_SIGNIN` is ignored. The app registration is single-tenant, so anyone else stops at Microsoft's login page |
| Privacy mode | Locked on for every session, including yours |
| SCIM | Off (returns 403), and creating SCIM tokens is disabled |
| Writes | Everything stays clickable and audited, but the persona accounts and any Microsoft-signed-in owner can't have their roles changed or sessions revoked. Writes are rate-limited (below), and the whole database is wiped and reseeded every night |
| Visitor privacy | IP addresses aren't stored in the audit log. Rate limiting keys on an HMAC of the IP, never the IP itself. How long pages took on a visitor's device isn't stored |
| Search engines | Every page sends `noindex, nofollow` |

### Rate limits

Fixed one-minute windows per visitor, stored in the `rate_limits` table (migration 003), only active
with `PUBLIC_DEMO=true`:

| Bucket | Limit | Covers |
|---|---|---|
| `signIn` | 10 / minute | Demo persona buttons, **Sign in with Microsoft**, and the audit entries of sign-ins that failed |
| `write` | 30 / minute | Every server action (budgets, trial resets, role changes, hiding an event, audit verify…) and the CSV export |
| `view` | 30 / minute | The audit entries of opening a user or a request, or of being refused a page. Past that, the page still answers, without an entry |
| `search` | 120 / minute | The search panel (`/api/search`) |

Limits live in `src/lib/rate-limit.ts`. Vercel's Firewall can add an edge rate limit on top if the
site ever gets real traffic.

### Nightly reset

`vercel.json` schedules `GET /api/cron/reset-demo` daily at 09:00 UTC (Hobby crons run once a day,
some time within that hour). Vercel sends `Authorization: Bearer $CRON_SECRET`. The route drops and
recreates the schema, then seeds the fictional dataset. It returns 404 unless `PUBLIC_DEMO=true`,
so it can never wipe a database with real data.

The same reset runs at deploy time when a new version brings migrations the demo database hasn't had
(`scripts/vercel-build.ts`, the build command in `vercel.json`). Without it, new screens would be
missing their tables until the next morning. It only runs for a **production** build with
`PUBLIC_DEMO=true`; preview builds share the database and leave it alone. If it fails, the build stops
and the version that is live stays up, but part of its data may be missing. The next build notices and
starts over (the seed's last step is to write `demo_complete`), and so does the next nightly reset.

Because the reset wipes the `admins` table, your Microsoft-signed-in owner row is recreated on your
next sign-in through `BOOTSTRAP_OWNER_EMAILS`.

## Deploy it

### 1. Vercel project and database

1. Sign in at [vercel.com](https://vercel.com) with GitHub (Hobby plan) and **Add New → Project →
   Import** `colebui/wg-admin-tool`. Framework preset: Next.js. Don't deploy yet if it offers to;
   if it does deploy, the first build simply fails until step 2.
2. In the project, open **Storage → Create Database → Neon** (free plan, in the region your
   functions run in: Vercel's default is `iad1`, which is `us-east-1`). Connect it to the project for all environments. This sets `DATABASE_URL`.

### 2. Environment variables (Settings → Environment Variables, Production)

| Variable | Value |
|---|---|
| `PUBLIC_DEMO` | `true` |
| `APP_URL` | `https://<project>.vercel.app` (the production domain Vercel shows, no trailing slash) |
| `SESSION_SECRET` | `openssl rand -base64 32` |
| `CRON_SECRET` | `openssl rand -hex 24` |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | From the **World Guide Admin** app registration (same values as your local `.env`) |
| `BOOTSTRAP_OWNER_EMAILS` | The Entra account(s) you sign in with, comma-separated |

`PUBLIC_DEMO` and `DATABASE_URL` must be available to builds as well as at runtime, which is Vercel's
default for every variable.

Do **not** set `WORLD_GUIDE_ADMIN_API_URL`, `WORLD_GUIDE_ADMIN_API_KEY`, `DEMO_LOGIN`,
`FORCE_PRIVACY_MODE` or `ALLOW_JIT_SIGNIN` (the first two are ignored anyway; the rest are implied
or forced by `PUBLIC_DEMO`). Mark the three secrets as **Sensitive**.

### 3. Entra redirect URI

In Entra admin center → **App registrations → World Guide Admin → Authentication → Web → Redirect
URIs**, add `https://<project>.vercel.app/auth/callback` next to the localhost ones, and save.
Or with the Azure CLI:

```bash
APP_ID=<ENTRA_CLIENT_ID>
az ad app update --id "$APP_ID" --web-redirect-uris \
  $(az ad app show --id "$APP_ID" --query "web.redirectUris[]" -o tsv) \
  https://<project>.vercel.app/auth/callback
```

Keep **Supported account types** on *this organizational directory only*.

### 4. Deploy and seed

Deploy (or **Redeploy** after adding the variables), then seed the database once:

```bash
curl -H "Authorization: Bearer $CRON_SECRET" https://<project>.vercel.app/api/cron/reset-demo
# {"ok":true,"ms":...}
```

From then on the nightly cron keeps it fresh. Run the same command any time to reset by hand.

### 5. Check it

- `https://<project>.vercel.app/login` shows the demo banner, **Sign in with Microsoft** and the
  three persona buttons.
- A persona button lands on the dashboard with masked names.
- **Sign in with Microsoft** with a bootstrap account lands you in as Owner. Any other account in
  your tenant gets "hasn't been provisioned"; accounts outside the tenant never get past Microsoft.

## Cost

Free on Vercel Hobby (personal, non-commercial use) and Neon's free plan. The Neon database suspends
when idle, so the first page after a quiet spell takes a second or two longer. A custom domain is the
only thing that would cost money (roughly $10–15 a year), and it's optional.
