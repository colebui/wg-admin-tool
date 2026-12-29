# World Guide Admin

**An enterprise-style admin console for [World Guide](https://github.com/colebui/world-tour-guide),
an AI tour-guide iPhone app.** Admins sign in with Microsoft Entra ID, can be provisioned and
deprovisioned over SCIM 2.0, get viewer / editor / owner permissions by hand or from their Entra groups,
and every action lands in a tamper-evident audit log. The main screen shows what each app user
costs in Anthropic, OpenAI, ElevenLabs and Google Maps calls, down to the tokens of a single request.
Others show where new people stop during their free trial, what is trending near the app's users, how long each
step of a guide takes, and whether every service World Guide depends on is up.

![Overview dashboard in dark mode, with privacy mode masking user names and emails](docs/screenshots/overview-dark.png)

> Everything in the screenshots is fictional seed data, shown with **privacy mode** on:
> emails, names and IP addresses are replaced with `***` on the server.

<p align="center">
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/colebui/world-tour-guide/main/docs/screens/map-dark.webp"><img src="https://raw.githubusercontent.com/colebui/world-tour-guide/main/docs/screens/map.webp" width="24%" alt="The map with the card of a place: its rating, a line about it, Listen and Directions"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/colebui/world-tour-guide/main/docs/screens/place-dark.webp"><img src="https://raw.githubusercontent.com/colebui/world-tour-guide/main/docs/screens/place.webp" width="24%" alt="A place's page: a picture, Listen, Directions, Add to list, Share, and the hot meter with the reason"></picture>
  <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/colebui/world-tour-guide/main/docs/screens/discover-dark.webp"><img src="https://raw.githubusercontent.com/colebui/world-tour-guide/main/docs/screens/discover.webp" width="24%" alt="Discover: the trip planner, places that are hot right now, and what's on tonight"></picture>
  <br>
  <sub>The <a href="https://github.com/colebui/world-tour-guide">World Guide</a> iPhone app this console administers, in its demo mode with made-up guides, ratings and events.</sub>
</p>

## Highlights

| | |
|---|---|
| **Single sign-on** | Entra ID OIDC: auth code + PKCE, state, nonce, tenant check. Accounts are linked by Entra object id, so an email change or a look-alike account can't take one over. |
| **SCIM 2.0 provisioning** | `/scim/v2/Users` and `/Groups` with filtering, paging, PATCH (both Entra dialects), PUT, DELETE. Deactivating someone in Entra kills their sessions immediately. |
| **Role-based access** | Viewer, editor and owner roles mapped from Entra groups. One permission matrix, enforced on the server for every page, action and API route; denials are audited. |
| **Audit log** | Every sign-in, admin action, SCIM change, data view and denied attempt. Append-only (Postgres triggers) and SHA-256 hash-chained, with one-click verification and CSV export. World Guide's own log (deleted accounts, reset trials, changed limits, hidden events, guides made by hand) is one tab away. |
| **Spend dashboard** | Daily spend by provider, cost per user and per guide, a breakdown by model, and a per-user page with the latest paid calls and their input, cached and output tokens. The backend's daily and monthly spending limits and the ElevenLabs credits left are on top. |
| **Funnels** | Where new people stop during their free days. The trial from the first tap to the subscription, 15 funnels from setup to sign-up, search, favorites and lists, and every button in the app: how many people, in which order, and how long after. Testers and others who had the app before are on a view of their own. The app counts by a random number that isn't kept with the account, and never says which place, list or words it was about. |
| **Tokens** | What each person may use up. Every action in the app takes as many tokens as it costs cents on average, and how many someone gets a month goes by their plan, with packs to buy on top. Shows what everyone used and has left, who ran out, what was new and what was there already, and what those saved answers would have cost. An editor can give someone another number a month, and the backend goes by it at once. |
| **Risk** | How much each account looks like a bot, or like someone who gets around the limits: a score from 0 to 100, and the reasons behind it in plain words. For now it only watches, and shows who would have been checked or blocked. Several accounts of one person lead to each other and share the same tokens. |
| **Manual guides** | Guides that were made before anyone opened the place, in batches or one by one: how many, in which cities, what they cost next to one that somebody waits for, and how many have been opened since. |
| **Discover** | The places on the app's hot meter with the reasons behind each score, the events it found (karaoke on Thursdays) with a link to where, and what Walk mode's alerts do. An editor can hide a wrong event from every phone, on one day of the week or on all of them. |
| **Connections** | All 28 databases, APIs and services World Guide and this console talk to: what for, which key, what it costs, and how it has been doing, measured from real requests. |
| **Performance (OpenTelemetry)** | The backend emits one trace per request with a span per step and GenAI semantic conventions on the Claude call. The console compares releases on what people wait for, says when 10x can't be reached and why, and shows latency per step, a waterfall of a typical guide, top failures and the slowest requests, each joined to what it cost. [More](docs/PERFORMANCE.md) |
| **Privacy mode** | On by default and locked on for viewers. Masking runs server-side, so masked names and emails never reach the browser, the CSV or a screen recording. After 30 days the record of a request no longer says who asked or where, and a paid call no longer says where. |
| **iOS-style UI** | Sidebar and glass bars, inset grouped lists, segmented controls, sheets, ⌘K search, light, dark and phone. Tabs switch in 27 to 45 ms ([measured](docs/PERFORMANCE.md#how-fast-the-console-is)). Follows the shared [UI guide](docs/UI-GUIDE.md). |

<table>
  <tr>
    <td><img src="docs/screenshots/discover-light.png" alt="Discover: trending places with their hot meter and how each score moved over 30 days"></td>
    <td><img src="docs/screenshots/connections-dark.png" alt="Connections: every database, API and service with its health"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/user-detail-light.png" alt="A user's spend by model and per-call token table"></td>
    <td><img src="docs/screenshots/performance-dark.png" alt="Performance screen: before and now, latency over time, per-step latency and failures"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/funnels-dark.png" alt="Funnels: how far new people get in their free trial, where they stop, and how long they stay"></td>
    <td><img src="docs/screenshots/visitor-light.png" alt="One visitor, known by a random number only: every step in the app with its time"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/tokens-light.png" alt="Tokens: how much of their month everyone has used, and what each thing in the app takes"></td>
    <td><img src="docs/screenshots/guides-dark.png" alt="Manual guides: batches written ahead, where, and what they cost"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/users-light.png" alt="App users: what everyone spent and how much of their month they have used"></td>
    <td><img src="docs/screenshots/risk-dark.png" alt="Risk: which accounts look like a bot, why, and what the score would lead to"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/trace-light.png" alt="One guide request as a span waterfall with the model call's span open"></td>
    <td><img src="docs/screenshots/admins-dark.png" alt="Admins provisioned from Entra with roles from groups"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/audit-dark.png" alt="Hash-chained audit log with an expanded entry"></td>
    <td><img src="docs/screenshots/login-light.png" alt="Sign in with Microsoft"></td>
  </tr>
</table>

## How it fits together

```mermaid
flowchart LR
  Entra["Microsoft Entra ID"] -- "OIDC sign-in" --> Console
  Entra -- "SCIM 2.0 (users, groups)" --> Console
  Console["World Guide Admin<br/>Next.js + TypeScript"] --> PG[("Postgres")]
  Console -- "pull users, spend, tokens, risk scores, traces, steps in the app, trending places, events" --> API["World Guide backend<br/>(Firebase Functions)"]
  App["World Guide iPhone app"] --> API
```

The World Guide backend logs one row per paid API call (model, tokens, characters, cost) and one
OpenTelemetry trace per request, counts everyone's tokens, and works out how much an account looks like a
bot. The app tells it which buttons people tap, under a random number. The console pulls all of it on a
schedule, together with trending places, events and Walk mode's daily totals, stores it in Postgres, and
joins it to users and to each other. Only the taps stay apart: they come without an account, and nothing here
connects them with one.
More in World Guide's [design doc](https://github.com/colebui/world-tour-guide/blob/main/docs/DESIGN.md#15-admin-console).

## Roles

| Can… | Viewer | Editor | Owner |
|---|:-:|:-:|:-:|
| See the dashboard, Discover, performance, funnels, tokens, risk scores, manual guides, connections, app users and admins | ✓ | ✓ | ✓ |
| Change how many tokens someone gets, reset free trials, hide an event from the app, run a sync | | ✓ | ✓ |
| Turn off privacy mode, read and export the audit log | | ✓ | ✓ |
| Change roles and group mappings, manage SCIM tokens | | | ✓ |

## Quick start

```bash
npm install
cp .env.example .env     # set SESSION_SECRET
docker compose up -d     # Postgres
npm run db:reset         # schema + fictional demo data
npm run dev              # http://localhost:3000 → "explore the demo as Owner"
```

Connecting a real Entra tenant takes about 30 minutes: [docs/ENTRA-SETUP.md](docs/ENTRA-SETUP.md).

## Tech

Next.js 16 (App Router, server actions) · React 19 · TypeScript ·
PostgreSQL 16 with plain SQL migrations (`pg`) · `openid-client` · Vitest (integration tests
against real Postgres) · Playwright · GitHub Actions.

## Docs

| | |
|---|---|
| [SETUP.md](docs/SETUP.md) | Local setup, environment variables, scripts, deploying |
| [ENTRA-SETUP.md](docs/ENTRA-SETUP.md) | App registration, enterprise app, SCIM provisioning, group → role mapping |
| [SCIM.md](docs/SCIM.md) | Endpoints, filters, PATCH behavior, curl examples |
| [DESIGN.md](https://github.com/colebui/world-tour-guide/blob/main/docs/DESIGN.md) | In World Guide's repository: how the app, its backend and this console work together, and why. [Section 15](https://github.com/colebui/world-tour-guide/blob/main/docs/DESIGN.md#15-admin-console) is about the console |
| [PERFORMANCE.md](docs/PERFORMANCE.md) | OpenTelemetry traces: data flow, what the Performance screen shows, definitions, privacy. How fast the console itself is, before and after |
| [PUBLIC-DEMO.md](docs/PUBLIC-DEMO.md) | The free public showcase on Vercel + Neon: what it locks down, rate limits, nightly reset, deploy steps |
| [SECURITY.md](docs/SECURITY.md) | Controls, privacy mode, what to do before production |
| [UI-GUIDE.md](docs/UI-GUIDE.md) | Shared design language for World Guide, Larpify and this console |
| [DEMO.md](docs/DEMO.md) | Shot list for recording a walkthrough |

## Testing

```bash
npm test            # 250 unit + integration tests: SCIM flows, sign-in mapping, audit chain, sync, traces, limits
npm run test:e2e    # 50 Playwright tests: a viewer sees nothing unmasked on any page, nothing is left after
                    # signing out, every page works on a phone and logs no error, charts read as tables
npm run measure     # how long every page takes, on the server and from click to page
```

CI runs type checking, both suites and a production build against Postgres on every pull request and every push to `main`.
