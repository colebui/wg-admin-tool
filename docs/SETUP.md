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

Pick **Owner**, **Editor** or **Viewer** on the sign-in page. These buttons need `DEMO_LOGIN=true`
and a database the demo seed filled: the seed leaves a mark in it. A database with real World Guide data
never offers them, whatever `DEMO_LOGIN` says. Nor does a demo database that was seeded before there was a
mark. Fill that one again with `npm run db:reset -- --drop <database>`.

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
| `DEMO_LOGIN` | no | Shows the demo persona buttons, on a database with demo data only. Default `false` |
| `FORCE_PRIVACY_MODE` | no | Locks privacy mode on for everyone. Use while recording |
| `PUBLIC_DEMO` | no | Public showcase mode. See [PUBLIC-DEMO.md](PUBLIC-DEMO.md). Only on a database you can wipe |
| `WORLD_GUIDE_ADMIN_API_URL`, `WORLD_GUIDE_ADMIN_API_KEY` | for real data | World Guide `adminApi` URL and its `ADMIN_API_KEY` secret |
| `CRON_SECRET` | for scheduled sync | Bearer secret for `GET /api/cron/sync` |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run db:migrate` | Applies new files in `db/migrations` |
| `npm run db:reset` | Drops everything, migrates, seeds demo data. Refuses if the database holds data and isn't marked as a demo, unless you name it: `-- --drop <database>` |
| `npm run sync` | One pull from World Guide's adminApi |
| `npm run token:create -- "name"` | Creates a SCIM token without signing in |
| `npm run sample:usage` | Adds fictional usage for the users already in the database (ids start with `sample-`); `-- --clear` removes it |
| `npm run demo:traces` | Adds 60 days of fictional OpenTelemetry traces to a demo database (name must contain `demo`); `-- --clear` removes them and the paid calls that came with them. See [PERFORMANCE.md](PERFORMANCE.md#demo-data) |
| `npm test` | Unit + integration tests (needs Postgres; uses `TEST_DATABASE_URL` or `wga_test`) |
| `npm run test:e2e` | Playwright against a running, seeded server |
| `npm run screenshots -- --scheme dark` | Regenerates `docs/screenshots` |
| `npm run measure` | Times every page of a running console with demo sign-in: server, first visit and click. See [PERFORMANCE.md](PERFORMANCE.md#how-fast-the-console-is) |

For tests, create the test database once: `createdb -h localhost -U wga wga_test`
(or `docker compose exec postgres createdb -U wga wga_test`).

## Connecting real World Guide data

The World Guide backend exposes `adminApi` (see the backend's `docs/usage-and-audit.md`).
Once it's deployed with an `ADMIN_API_KEY`:

1. Set `WORLD_GUIDE_ADMIN_API_URL` and `WORLD_GUIDE_ADMIN_API_KEY`.
2. `npm run db:migrate` on an empty database, then `npm run sync`. Not on one with demo data: the sync refuses a
   database that has the seed's mark. It can't tell one that was seeded before there was a mark, and made-up
   people would end up in the real numbers.
3. Sign in with Microsoft: connect Entra ID ([ENTRA-SETUP.md](ENTRA-SETUP.md)) and put yourself in
   `BOOTSTRAP_OWNER_EMAILS`. There is no way in without a password: the demo personas only work on demo data. If an
   older version put them in this database, the Admins page lists them as "Can’t sign in".
4. Optional: if your real users haven't made many paid calls yet, `npm run sample:usage` adds 90 days
   of fictional usage for them. Every sample row's id starts with `sample-`, and
   `npm run sample:usage -- --clear` removes exactly those rows. Until you clear them, totals include made-up spend.
5. Every stream arrives with the same sync: users, spend, World Guide's own audit log, traces, trending
   places, local events, walking alerts, background jobs, batches of guides, everyone's tokens with the price
   list, risk scores with what gives how many points, the phones' speed timings, and what new people do in the app. For one the deployed
   backend doesn't have yet, Settings says "Not in the live backend yet" and the rest carries on.
6. Schedule `GET /api/cron/sync` (for example every 15 minutes) with `Authorization: Bearer $CRON_SECRET`.
7. Say once how many points each sign gives in the risk score, see below. Until then the Risk page says "No points
   yet".

Tip: keep two databases, one for real data and one seeded with `npm run db:reset` for recording
demos, and switch `DATABASE_URL` between them.

### Points for the risk score

The backend collects the signs from its first day, and works out a score as soon as it knows what each of them
counts. Both repositories are public, and whoever knows the points knows how to stay below them, so they are in
neither. Write them to a file outside of the repositories, in the format of `rules` under
["Risk score" in the backend's docs](https://github.com/colebui/world-tour-guide/blob/main/docs/usage-and-audit.md#risk-score),
and send it:

```bash
jq '{ actor: { id: "setup" }, reason: "First points", rules: . }' rules.json |
  curl -X POST "$WORLD_GUIDE_ADMIN_API_URL/risk/rules" -H "Authorization: Bearer $WORLD_GUIDE_ADMIN_API_KEY" \
    -H "Content-Type: application/json" -d @-
```

The scores of the last four weeks are there with the next sync, since the backend keeps the signs and not the
scores. To change the points, send all of them again. World Guide's log keeps who did it and what they were. The
ones in `scripts/risk-gen.ts` are made up for the demo.

## Deploying

Any Node host with Postgres works. A low-cost path:

- **App:** Vercel, Render, Fly.io or Cloud Run (`npm run build && npm start`).
- **Database:** Neon, Supabase or Cloud SQL. Run `npm run db:migrate` on deploy.
- **Scheduler:** Vercel Cron, Cloud Scheduler or a GitHub Actions schedule hitting `/api/cron/sync`.

Then update the Entra redirect URI and SCIM tenant URL to the deployed `APP_URL`, and go
through the production list in [SECURITY.md](SECURITY.md).

## Public demo

`PUBLIC_DEMO=true` turns a deployment into a safe showcase that anyone can open: fictional data
only, persona sign-in, privacy mode locked on, SCIM and the World Guide backend off, rate-limited
writes, no visitor IPs stored, and a nightly reset. Microsoft sign-in stays available for your own
tenant's bootstrap owners. Only use it on a database you can wipe.

See [PUBLIC-DEMO.md](PUBLIC-DEMO.md) for what it locks down and the step-by-step Vercel + Neon deploy.
