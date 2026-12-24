# Recording the demo video

A walkthrough of about five minutes that shows SSO, SCIM, RBAC, auditing and the spend dashboard.
Everything on screen stays masked.

## Before you record

If your `.env` normally points at real data, change it first:

- `DATABASE_URL`: your demo database. The next command deletes everything in the one it names. It refuses
  when that isn't demo data, but don't rely on it.
- `WORLD_GUIDE_ADMIN_API_URL` and `WORLD_GUIDE_ADMIN_API_KEY`: comment them out. Otherwise **Sync now**
  pulls real users into the demo database, which signs the demo roles out until the next reset, and
  **Reset trial** sends a fictional uid to the real backend (which rejects it). Without them, trial resets
  and hidden events are simulated locally.

```bash
npm run db:reset                 # fresh fictional dataset
# .env: DEMO_LOGIN=true, FORCE_PRIVACY_MODE=true (nobody can unmask on camera)
npm run build && npm start
```

- Browser at 1440×900 (or 1920×1080), 100% zoom, hide bookmarks and extensions.
- If you'll show Entra, finish [ENTRA-SETUP.md](ENTRA-SETUP.md) first and keep its tabs ready.
  Entra pages show your tenant name and ids: crop or blur them in editing.
- Pick light or dark mode in macOS and stick with it.

## Shot list

1. **Sign-in (10s).** Show "Sign in with Microsoft" and the three demo roles. *"Admins sign in
   with Entra ID; for this demo I'll use seeded personas."* Click **Owner**.
2. **Overview (40s).** Hover the daily chart, switch 7 / 30 / 90 days, point at the spending
   limits, the ElevenLabs credits and the by-model breakdown. *"Every paid Anthropic, OpenAI,
   ElevenLabs and Google call the app makes is logged with tokens, characters and cost, then pulled in
   from the Firebase backend."*
3. **A user (40s).** Users → open the top spender (the avatar moves into the header). Show
   "Where it goes" and the per-call table with input, cached and output tokens. Set a budget.
4. **Privacy mode (15s).** *"Emails and names are masked on the server, so they never reach
   the browser."* Point at the locked switch.
5. **Discover (30s).** Open the hottest place and read the reasons behind its score. Switch to
   Events, find the karaoke night, hide it from the app with a reason. *"The app finds these on its
   own. If one is wrong, I can take it off every phone from here."*
6. **Performance (40s).** The before and now lines: what is 10 times faster, and what can't be because
   Claude alone needs longer. Hover the chart around the slow days about 11 days back and the line where
   2.1.0 went live. Open the slowest request, then the Claude span: tokens, time to first chunk, cost
   below. *"The backend is instrumented with OpenTelemetry: one span per step, GenAI semantic conventions
   on the model call, and every trace joins to what it cost."*
7. **Connections (15s).** Scroll once. *"Every database, API and service behind the app, with its health
   measured from real requests."*
8. **Admins & roles (40s).** Expand an admin: groups from Entra, effective role. Show the
   group → role mapping and the permission matrix. If Entra is connected: move a test user
   between groups, **Provision on demand**, refresh to show the new role.
9. **Audit log (30s).** Filter **Denied**, open an entry (IP masked, hash chain). Click
   **Verify integrity**. Export CSV. Switch to World Guide's own log and find the event you hid.
10. **Least privilege (20s).** Sign out, sign in as **Viewer**: no Audit tab, privacy locked,
    no budget controls. Visit `/audit` → "You don't have access". Sign back in as Owner and
    show the new `access.denied` entry.
11. **Settings (10s).** SCIM tenant URL and tokens, single sign-on, privacy mode.
12. **Close (10s).** GitHub repo: README, tests passing, docs.

## Talking points

- OIDC with PKCE and nonce; accounts linked by Entra object id, not email.
- SCIM 2.0 Users and Groups; deactivation revokes sessions instantly.
- Roles from Entra groups; permissions enforced on the server for every page and action.
- Append-only, hash-chained audit log with one-click verification.
- OpenTelemetry traces from a serverless backend without a collector: spans assembled per
  request and written before the response, pulled with the spend data, percentiles in Postgres.
- Tabs switch in 29 to 46 ms, 4 to 6 times faster than before the rebuild, with the reason it can't be 10.
- Postgres with plain SQL migrations; 122 unit and integration tests plus Playwright e2e in CI.
