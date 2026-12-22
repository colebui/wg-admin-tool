# Recording the demo video

A 3–4 minute walkthrough that shows SSO, SCIM, RBAC, auditing and the spend dashboard.
Everything on screen stays masked.

## Before you record

```bash
npm run db:reset                 # fresh fictional dataset
# .env: DEMO_LOGIN=true, FORCE_PRIVACY_MODE=true (nobody can unmask on camera)
npm run build && npm start
```

If the same `.env` normally points at real data, also comment out `WORLD_GUIDE_ADMIN_API_URL`
and `WORLD_GUIDE_ADMIN_API_KEY` while recording. Otherwise **Sync now** pulls real users into
the demo database and **Reset trial** sends a fictional uid to the real backend (which rejects
it). With the backend unset and `DEMO_LOGIN=true`, trial resets are simulated locally.

- Browser at 1440×900 (or 1920×1080), 100% zoom, hide bookmarks and extensions.
- If you'll show Entra, finish [ENTRA-SETUP.md](ENTRA-SETUP.md) first and keep its tabs ready.
  Entra pages show your tenant name and ids: crop or blur them in editing.
- Pick light or dark mode in macOS and stick with it.

## Shot list

1. **Sign-in (10s).** Show "Sign in with Microsoft" and the three demo roles. *"Admins sign in
   with Entra ID; for this demo I'll use seeded personas."* Click **Owner**.
2. **Overview (40s).** Hover the daily chart, switch 7 / 30 / 90 days, point at cost per
   guide and the by-model breakdown. *"Every paid Anthropic, OpenAI, ElevenLabs and Google call the app
   makes is logged with tokens, characters and cost, then pulled in from the Firebase backend."*
3. **A user (40s).** Users → open the top spender (avatar morphs into the header). Show
   "Where it goes" and the per-call table with input, cached and output tokens. Set a budget.
4. **Privacy mode (15s).** *"Emails, names and ids are masked on the server, so nothing
   sensitive is ever in the page."* Point at the locked switch.
5. **Admins & roles (40s).** Expand an admin: groups from Entra, effective role. Show the
   group → role mapping and the permission matrix. If Entra is connected: move a test user
   between groups, **Provision on demand**, refresh to show the new role.
6. **Audit log (30s).** Filter **Denied**, open an entry (IP masked, hash chain). Click
   **Verify integrity**. Export CSV.
7. **Least privilege (20s).** Sign out, sign in as **Viewer**: no Audit tab, privacy locked,
   no budget controls. Visit `/audit` → "You don't have access". Sign back in as Owner and
   show the new `access.denied` entry.
8. **Performance (40s).** Performance tab: hover the latency chart around the slow days about
   11 days back, point at the per-step bars and the anatomy of a typical guide (photos and
   narration run in parallel). Open the slowest request, then the Claude span: tokens, time to
   first chunk, cost below. *"The backend is instrumented with OpenTelemetry: one span per step,
   GenAI semantic conventions on the model call, and every trace joins to what it cost."*
9. **Settings (10s).** SCIM tenant URL and tokens, sync status for each stream.
10. **Close (10s).** GitHub repo: README, tests passing, docs.

## Talking points

- OIDC with PKCE and nonce; accounts linked by Entra object id, not email.
- SCIM 2.0 Users and Groups; deactivation revokes sessions instantly.
- Roles from Entra groups; permissions enforced on the server for every page and action.
- Append-only, hash-chained audit log with one-click verification.
- OpenTelemetry traces from a serverless backend without a collector: spans assembled per
  request and written before the response, pulled with the spend data, percentiles in Postgres.
- Postgres with plain SQL migrations; 54 integration tests plus Playwright e2e in CI.
