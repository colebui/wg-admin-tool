# Recording the demo video

A walkthrough of about six minutes that shows SSO, SCIM, RBAC, auditing, the spend dashboard, funnels and people's tokens.
Everything on screen stays masked.

## Before you record

If your `.env` normally points at real data, point `DATABASE_URL` at your demo database first. The next
command deletes everything in the one it names. It refuses when that isn't marked as a demo, but don't rely
on it. The backend's address and key can stay: with a demo database the console never uses them, and trial
resets, new numbers of tokens and hidden events are simulated.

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
   "Where it goes" and the per-call table with input, cached and output tokens. Change
   their tokens a month to 3,000 and watch the bar follow.
4. **Tokens (25s).** The four figures, the people at the top of the list, then what people get. *"Whatever costs
   us money takes tokens, one for each cent it costs on average. How many someone gets goes by their plan, so
   a subscription pays for itself. An answer that is there already takes none, and here is what those would
   have cost."*
5. **Funnels (35s).** Through the free trial: read the sentence on top, then follow the bars down. Point at *What
   people try, and when*: sign-up, search, favorites, lists. Open *Favorites and lists* below, then a visitor at the
   end. *"Every button in the app says when it was tapped, so I can see at which step people leave, and how long it
   took them to get there. It counts by a random number, so it doesn't say who it was."*
6. **Risk (25s).** Read out the reasons of the account at the top, then open it: how the points add up to its
   score. *"Every account gets a score for how much it looks like a bot. For now it only watches. This page
   shows who would have been checked or blocked, so I can set the points right before anyone is."*
7. **Privacy mode (15s).** *"Emails and names are masked on the server, so they never reach
   the browser."* Point at the locked switch.
8. **Discover (30s).** Open the hottest place and read the reasons behind its score. Switch to
   Events, find the karaoke night, hide it from the app with a reason. *"The app finds these on its
   own. If one is wrong, I can take it off every phone from here."*
9. **Performance (40s).** The before and now lines: what is 10 times faster, and what can't be because
   Claude alone needs longer. Hover the chart around the slow days about 11 days back and the line where
   2.1.0 went live. Open the slowest request, then the Claude span: tokens, time to first chunk, cost
   below. *"The backend is instrumented with OpenTelemetry: one span per step, GenAI semantic conventions
   on the model call, and every trace joins to what it cost."*
10. **Manual guides (15s).** Open the bigger batch: cities, cost per guide, what wasn't used. *"These were
    written ahead for half the price, so the first person who opens one of these places doesn't wait."*
11. **Connections (15s).** Scroll once. *"Every database, API and service behind the app, with its health
    measured from real requests."*
12. **Admins & roles (40s).** Expand an admin: groups from Entra, effective role. Show the
    group → role mapping and the permission matrix. If Entra is connected: move a test user
    between groups, **Provision on demand**, refresh to show the new role.
13. **Audit log (30s).** Filter **Denied**, open an entry (IP masked, hash chain). Click
    **Verify integrity**. Export CSV. Switch to World Guide's own log and find the tokens you gave someone
    and the event you hid.
14. **Least privilege (20s).** Sign out, sign in as **Viewer**: no Audit tab, privacy locked,
    no way to change anyone's tokens. Visit `/audit` → "You don't have access". Sign back in as Owner and
    show the new `access.denied` entry.
15. **Settings (10s).** SCIM tenant URL and tokens, single sign-on, privacy mode.
16. **Close (10s).** GitHub repo: README, tests passing, docs.

## Talking points

- OIDC with PKCE and nonce; accounts linked by Entra object id, not email.
- SCIM 2.0 Users and Groups; deactivation revokes sessions instantly.
- Roles from Entra groups; permissions enforced on the server for every page and action.
- Append-only, hash-chained audit log with one-click verification.
- OpenTelemetry traces from a serverless backend without a collector: spans assembled per
  request and written before the response, pulled with the spend data, percentiles in Postgres.
- Funnels that don't say who it was: a random number per install that isn't kept with the account, days instead of
  times, no places, and a switch in the app that turns it off and deletes what was sent.
- Tabs switch in 27 to 45 ms, 4 to 6 times faster than before the rebuild, with the reason it can't be 10.
- Postgres with plain SQL migrations; 247 unit and integration tests and 50 browser tests in CI.
