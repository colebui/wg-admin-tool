# World Guide Admin

**An enterprise-style admin console for [World Guide](https://github.com/colebui/world-tour-guide),
an AI tour-guide iPhone app.** Admins sign in with Microsoft Entra ID, are provisioned and
deprovisioned over SCIM 2.0, get viewer / editor / owner permissions from their Entra groups,
and every action lands in a tamper-evident audit log. The main screen shows what each app user
costs in Anthropic, OpenAI, ElevenLabs and Google Maps calls, down to the tokens of a single request, and a
Performance screen built on OpenTelemetry traces shows how long each step of a guide takes.

![Overview dashboard in dark mode, with privacy mode masking user names and emails](docs/screenshots/overview-dark.png)

> Everything in the screenshots is fictional seed data, shown with **privacy mode** on:
> emails, names, ids and IPs are replaced with `***` on the server.

<p align="center">
  <img src="docs/screenshots/world-guide-app.gif" alt="The World Guide iPhone app: tapping a place on the map and opening its AI-written guide" width="300">
  <br>
  <sub>The <a href="https://github.com/colebui/world-tour-guide">World Guide</a> iPhone app this console administers.</sub>
</p>

## Highlights

| | |
|---|---|
| **Single sign-on** | Entra ID OIDC: auth code + PKCE, state, nonce, tenant check. Accounts are linked by Entra object id, so an email change or a look-alike account can't take one over. |
| **SCIM 2.0 provisioning** | `/scim/v2/Users` and `/Groups` with filtering, paging, PATCH (both Entra dialects), PUT, DELETE. Deactivating someone in Entra kills their sessions immediately. |
| **Role-based access** | Viewer, editor and owner roles mapped from Entra groups. One permission matrix, enforced on the server for every page, action and API route; denials are audited. |
| **Audit log** | Every sign-in, admin action, SCIM change, data view and denied attempt. Append-only (Postgres triggers) and SHA-256 hash-chained, with one-click verification and CSV export. |
| **Spend dashboard** | Daily spend by provider, cost per user and per guide, a breakdown by model, and a per-user page listing every paid call with input, cached and output tokens. |
| **Performance (OpenTelemetry)** | The backend emits one trace per guide request with a span per step and GenAI semantic conventions on the Claude call. The console shows p95 and median latency over time, latency and failure rate per step, a waterfall of a typical guide, top failures, and the slowest requests per user, each joined to what it cost. [More](docs/PERFORMANCE.md) |
| **Privacy mode** | On by default and locked on for viewers. Masking runs server-side, so masked data never reaches the browser, the CSV or a screen recording. |
| **iOS-style UI** | Sidebar and translucent bars, inset grouped lists, segmented controls, sheets, smooth view transitions, light and dark. Follows the shared [UI guide](docs/UI-GUIDE.md). |

<table>
  <tr>
    <td><img src="docs/screenshots/user-detail-light.png" alt="A user's spend by model and per-call token table"></td>
    <td><img src="docs/screenshots/performance-dark.png" alt="Performance screen: latency over time, per-step latency and failures"></td>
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
  Console -- "pull usage, users, audit, traces" --> API["World Guide adminApi<br/>(Firebase Functions)"]
  App["World Guide iPhone app"] --> API
```

The World Guide backend logs one row per paid API call (model, tokens, characters, cost) and one
OpenTelemetry trace per guide request. The console pulls both on a schedule, stores them in
Postgres, and joins them to users and to each other.
More in [ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Roles

| Can… | Viewer | Editor | Owner |
|---|:-:|:-:|:-:|
| See the dashboard, app users, admins and performance traces | ✓ | ✓ | ✓ |
| Set budgets, reset free trials, run a sync | | ✓ | ✓ |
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

Next.js 16 (App Router, server actions, React 19 view transitions) · TypeScript ·
PostgreSQL 16 with plain SQL migrations (`pg`) · `openid-client` · Vitest (integration tests
against real Postgres) · Playwright · GitHub Actions.

## Docs

| | |
|---|---|
| [SETUP.md](docs/SETUP.md) | Local setup, environment variables, scripts, deploying |
| [ENTRA-SETUP.md](docs/ENTRA-SETUP.md) | App registration, enterprise app, SCIM provisioning, group → role mapping |
| [SCIM.md](docs/SCIM.md) | Endpoints, filters, PATCH behavior, curl examples |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, data model, request lifecycle, audit chain, sync |
| [PERFORMANCE.md](docs/PERFORMANCE.md) | OpenTelemetry traces: data flow, what the Performance screen shows, definitions, privacy |
| [PUBLIC-DEMO.md](docs/PUBLIC-DEMO.md) | The free public showcase on Vercel + Neon: what it locks down, rate limits, nightly reset, deploy steps |
| [SECURITY.md](docs/SECURITY.md) | Controls, privacy mode, what to do before production |
| [UI-GUIDE.md](docs/UI-GUIDE.md) | Shared design language for World Guide, Larpify and this console |
| [DEMO.md](docs/DEMO.md) | Shot list for recording a walkthrough |

## Testing

```bash
npm test            # 54 unit + integration tests: SCIM flows, sign-in mapping, audit chain, sync, traces
npm run test:e2e    # Playwright: viewer can't unmask or open the audit log, editor actions are audited,
                    # Performance and trace pages leak no unmasked data
```

CI runs type checking, both suites and a production build against Postgres on every push.
