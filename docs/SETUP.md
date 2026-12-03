# Setup

## Requirements

- Node.js 22+
- Postgres 16 (Docker is easiest)

## Run it locally with demo data

```bash
git clone https://github.com/colebui/wg-admin-tool.git && cd wg-admin-tool
npm install
cp .env.example .env            # then set SESSION_SECRET (openssl rand -base64 32)
docker compose up -d            # Postgres on localhost:5432
npm run db:reset                # create tables + seed the fictional demo dataset
npm run dev                     # http://localhost:3000
```

Pick **Owner**, **Editor** or **Viewer** on the sign-in page. Demo sign-in is controlled by
`DEMO_LOGIN` and should be `false` anywhere with real data.

`npm run db:seed` prints a SCIM token for local testing; try the examples in [SCIM.md](SCIM.md).

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | Postgres connection string |
| `APP_URL` | yes | Public origin, used for the OIDC redirect URI and SCIM `meta.location`. `https://` turns on Secure cookies |
| `SESSION_SECRET` | yes | 32+ random characters; signs the short-lived OIDC state cookie |
| `ENTRA_TENANT_ID`, `ENTRA_CLIENT_ID`, `ENTRA_CLIENT_SECRET` | for SSO | From the Entra app registration ([ENTRA-SETUP.md](ENTRA-SETUP.md)) |
| `BOOTSTRAP_OWNER_EMAILS` | for SSO | Comma-separated UPNs that become owners on first sign-in |
| `ALLOW_JIT_SIGNIN` | no | `true` lets any tenant user sign in (role still comes from groups). Default `false` |
| `DEMO_LOGIN` | no | Shows the demo persona buttons. Default `false` |
| `FORCE_PRIVACY_MODE` | no | Locks privacy mode on for everyone. Use while recording |
| `PUBLIC_DEMO` | no | Public showcase mode. See [Public demo](#public-demo). Only on a database you can wipe |
| `WORLD_GUIDE_ADMIN_API_URL`, `WORLD_GUIDE_ADMIN_API_KEY` | for real data | World Guide `adminApi` URL and its `ADMIN_API_KEY` secret |
| `CRON_SECRET` | for scheduled sync | Bearer secret for `GET /api/cron/sync` |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run db:migrate` | Applies new files in `db/migrations` |
| `npm run db:reset` | Drops everything, migrates, seeds demo data (refuses in production) |
| `npm run sync` | One pull from World Guide's adminApi |
| `npm run token:create -- "name"` | Creates a SCIM token without signing in |
| `npm run sample:usage` | Adds fictional usage for the users already in the database (ids start with `sample-`); `-- --clear` removes it |
| `npm run demo:traces` | Adds 60 days of fictional OpenTelemetry traces to a demo database (name must contain `demo`); `-- --clear` removes them. See [PERFORMANCE.md](PERFORMANCE.md#demo-data) |
| `npm test` | Unit + integration tests (needs Postgres; uses `TEST_DATABASE_URL` or `wga_test`) |
| `npm run test:e2e` | Playwright against a running, seeded server |
| `npm run screenshots -- --scheme dark` | Regenerates `docs/screenshots` |

For tests, create the test database once: `createdb -h localhost -U wga wga_test`
(or `docker compose exec postgres createdb -U wga wga_test`).

## Connecting real World Guide data

The World Guide backend exposes `adminApi` (see the backend's `docs/usage-and-audit.md`).
Once it's deployed with an `ADMIN_API_KEY`:

1. Set `WORLD_GUIDE_ADMIN_API_URL` and `WORLD_GUIDE_ADMIN_API_KEY`.
2. `npm run db:migrate` on an empty database, then `npm run sync`. Don't run the full seed here:
   it would mix fictional users into the real numbers.
3. Until Entra ID is connected, `npm run db:seed -- --personas-only` adds just the three demo
   sign-in personas so `DEMO_LOGIN=true` works against the real data.
4. Optional: if your real users haven't made many paid calls yet, `npm run sample:usage` adds 90 days
   of fictional usage for them. Every sample row's id starts with `sample-`, and
   `npm run sample:usage -- --clear` removes exactly those rows. Until you clear them, totals include made-up spend.
5. Performance traces arrive with the same sync once the backend version with tracing is
   deployed. Until then Settings shows the traces stream as "Backend not deployed".
6. Schedule `GET /api/cron/sync` (for example every 15 minutes) with `Authorization: Bearer $CRON_SECRET`.

Tip: keep two databases, one for real data and one seeded with `npm run db:reset` for recording
demos, and switch `DATABASE_URL` between them.

## Deploying

Any Node host with Postgres works. A low-cost path:

- **App:** Vercel, Render, Fly.io or Cloud Run (`npm run build && npm start`).
- **Database:** Neon, Supabase or Cloud SQL. Run `npm run db:migrate` on deploy.
- **Scheduler:** Vercel Cron, Cloud Scheduler or a GitHub Actions schedule hitting `/api/cron/sync`.

Then update the Entra redirect URI and SCIM tenant URL to the deployed `APP_URL`, and go
through the production list in [SECURITY.md](SECURITY.md).

## Public demo

`PUBLIC_DEMO=true` turns a deployment into a safe showcase that anyone can open:

- Only the fictional seed data. Visitors sign in with the Owner, Editor and Viewer buttons, and
  privacy mode is locked on.
- Entra sign-in, SCIM (including creating tokens) and the World Guide backend are off, even if
  their variables are set. Visitors' IP addresses aren't stored in the audit log.
- The three demo personas can't have their roles changed or sessions revoked, so the buttons keep
  working for the next visitor. Everything else stays clickable and audited.
- A banner explains all this, and `GET /api/cron/reset-demo` (Bearer `CRON_SECRET`) wipes and
  reseeds the database. `vercel.json` schedules it daily. The route returns 404 unless
  `PUBLIC_DEMO=true`, so it can never touch a real database.

On Vercel with Neon:

1. Import the repo in Vercel, then add a Neon database from the project's **Storage** tab. That sets
   `DATABASE_URL` for you.
2. Add the environment variables `PUBLIC_DEMO=true`, `SESSION_SECRET` (`openssl rand -base64 32`),
   `CRON_SECRET` (`openssl rand -hex 24`) and `APP_URL` (the deployment's `https://` URL). Leave out
   every Entra and World Guide variable.
3. Deploy, then seed it once:
   `curl -H "Authorization: Bearer $CRON_SECRET" https://<your-app>/api/cron/reset-demo`.
