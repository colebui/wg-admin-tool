# Architecture

## System context

```mermaid
flowchart LR
  subgraph Entra["Microsoft Entra ID"]
    AR[App registration<br/>OIDC]
    EA[Enterprise app<br/>provisioning]
  end
  subgraph Console["World Guide Admin (Next.js)"]
    UI[Pages + server actions]
    SCIM[/scim/v2/]
    AUTH[/auth/login, /auth/callback/]
    CRON[/api/cron/sync/]
  end
  DB[(Postgres)]
  subgraph WG["World Guide backend (Firebase)"]
    API[adminApi Cloud Function]
    FS[(Firestore<br/>usage_events, audit_log,<br/>users, traces)]
  end
  Admin((Admin)) -- browser --> UI
  Admin -- sign in --> AR
  AR -- code + ID token --> AUTH
  EA -- SCIM 2.0, bearer token --> SCIM
  UI & SCIM & AUTH & CRON --> DB
  CRON -- pull, bearer key --> API
  UI -- reset trial --> API
  API --> FS
```

- **Identity** comes from Entra. Sign-in proves who someone is (OIDC); provisioning (SCIM)
  decides whether they exist in the console and which groups they're in.
- **Authorization** is the console's own: groups map to roles, roles to permissions.
- **Spend data** is pulled from World Guide's `adminApi` and stored in Postgres, so the
  dashboard is fast and keeps working if the backend is down. Contract:
  [world-tour-guide `docs/usage-and-audit.md`](https://github.com/colebui/world-tour-guide/blob/main/docs/usage-and-audit.md).
- **Performance data** is OpenTelemetry traces (one per guide request, a span per pipeline
  step) that the backend writes to Firestore and the same sync pulls into `traces` and
  `trace_spans`. See [PERFORMANCE.md](PERFORMANCE.md).

## Code map

```
src/
  proxy.ts                 cheap cookie gate → /login (real checks happen per request below)
  app/
    login/, forbidden/     public pages
    auth/login|callback    OIDC redirect + callback route handlers
    scim/v2/[...path]      SCIM route → lib/scim/handler.ts
    api/audit/export       CSV export (audit:read, masked by privacy mode)
    api/cron/sync          scheduled pull (CRON_SECRET)
    (console)/             authenticated pages: overview, users, users/[uid], performance,
                           performance/[traceId], admins, audit, settings
    actions.ts             every mutation (server actions), each permission-checked and audited
  lib/
    db.ts                  pg pool, query/one/tx helpers
    session.ts             server-side sessions, requirePermission(), auditAs()
    rbac.ts                roles, permission matrix (single source of truth)
    admins.ts              effective role = max(direct role, mapped group roles)
    signin.ts              Entra identity → admin (linking, bootstrap, JIT, refusals)
    oidc.ts                openid-client: PKCE, state, nonce, discovery
    audit.ts               append-only hash-chained audit log + verifier
    mask.ts                privacy-mode masking (***)
    scim/                  filter parser, PATCH engine, Users, Groups, discovery, handler
    spend.ts               dashboard queries
    traces.ts              Performance queries (percentiles, per-step stats, waterfall, failures)
    worldguide.ts          adminApi client + cursor sync + account-delete anonymisation
    tokens.ts              hashed bearer tokens (SCIM)
db/migrations/             plain SQL, applied in order by scripts/migrate.ts
scripts/                   migrate, seed (demo data and demo traces), demo-traces, sync, screenshots
tests/                     vitest: unit + integration against real Postgres
e2e/                       Playwright: RBAC, masking, audit flows in a real browser
```

## Data model

```mermaid
erDiagram
  admins ||--o{ admin_group_members : "member of"
  admin_groups ||--o{ admin_group_members : has
  admins ||--o{ sessions : has
  admins ||--o{ api_tokens : created
  app_users ||--o{ usage_events : "spent (uid)"
  app_users ||--o{ app_audit_events : "target (uid)"
  app_users ||--o{ traces : "requested (uid)"
  traces ||--o{ trace_spans : has
  traces }o--o{ usage_events : "request_id"

  admins { uuid id PK; text external_id UK; text oidc_subject UK; text user_name UK; bool active; admin_role role; text source }
  admin_groups { uuid id PK; text external_id UK; text display_name UK; admin_role role }
  sessions { text id_hash PK; uuid admin_id FK; bool privacy_mode; timestamptz expires_at; timestamptz last_seen_at }
  api_tokens { uuid id PK; text kind; text token_hash UK; text prefix; timestamptz revoked_at }
  app_users { text uid PK; text email; text plan; text_array used_days; numeric monthly_budget_usd }
  usage_events { text id PK; text uid; timestamptz occurred_at; text provider; text model; int input_tokens; int output_tokens; int characters; numeric cost_usd }
  app_audit_events { text id PK; text action; text target_uid; jsonb details }
  audit_log { bigserial id PK; text action; text outcome; jsonb details; text prev_hash; text hash }
  traces { text trace_id PK; timestamptz occurred_at; text status; float duration_ms; text uid; text request_id; text cache }
  trace_spans { text trace_id PK; text span_id PK; text parent_span_id; text step; int depth; float duration_ms; jsonb attributes }
  sync_state { text stream PK; text cursor; timestamptz last_ok_at }
```

## Request lifecycle

1. `proxy.ts` redirects requests without a session cookie to `/login`.
2. The page (or server action) calls `requirePagePermission()` / `requirePermission()`:
   - looks up `sha256(cookie)` in `sessions`, enforcing 12h absolute and 1h idle expiry;
   - loads the admin and recomputes the **effective role on every request** (so SCIM changes apply instantly);
   - rejects inactive or role-less admins and deletes their session;
   - checks the permission; on failure writes `access.denied` and shows `/forbidden` (or throws in actions).
3. The handler masks personal data if privacy mode is on, renders, and for mutations writes the audit entry inside the same transaction as the change.

## Roles and permissions

Defined once in [`src/lib/rbac.ts`](../src/lib/rbac.ts) and rendered on the Admins page.

| Permission | Viewer | Editor | Owner |
|---|:-:|:-:|:-:|
| View spending dashboard (`spend:read`) | ✓ | ✓ | ✓ |
| View app users and their usage (`appusers:read`) | ✓ | ✓ | ✓ |
| View admins, groups and roles (`admins:read`) | ✓ | ✓ | ✓ |
| Set budgets and reset free trials (`appusers:write`) | | ✓ | ✓ |
| Turn off privacy mode (`pii:reveal`) | | ✓ | ✓ |
| View and export the audit log (`audit:read`) | | ✓ | ✓ |
| View backend performance traces (`traces:read`) | ✓ | ✓ | ✓ |
| Run a World Guide sync (`sync:run`) | | ✓ | ✓ |
| Change roles and group mappings (`admins:write`) | | | ✓ |
| Create and revoke SCIM tokens (`tokens:manage`) | | | ✓ |

Guard rails: an owner can't remove the last owner (checked inside the transaction), and
demoting someone to no role ends their sessions.

## Audit log

Every admin action, sign-in (success, denied, failure), SCIM write, permission denial,
privacy toggle, export, sync and individual user view is recorded with actor, target,
outcome, IP, user agent and details.

Tamper evidence:

- `hash = sha256(prev_hash | canonical_json(row))`, so every row commits to everything before it.
- Writers take a transaction-scoped advisory lock, so concurrent writes still form one chain.
- Postgres triggers reject `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log`.
- **Verify integrity** (Audit page) recomputes the whole chain and reports the first bad row.
  The test suite proves it catches an edit made with the trigger disabled.

For production, also stream the log to write-once storage (e.g. a SIEM or object lock),
because a database superuser could rewrite the entire chain.

## Sync from World Guide

`syncWorldGuide()` pages through `GET /users`, `/usage`, `/audit` and `/traces` with
`nextCursor`, upserting by id. Usage, audit and traces resume from the last stored cursor;
users are re-read in full each run because they're paged by uid. A trace's spans are written
once, when the trace is first inserted. If the backend answers `404` for `/traces` (deployed
before tracing), that stream records "backend not deployed" and the others still succeed.
When an `account.delete` event arrives, the console anonymises its copy (usage and traces
`uid → "deleted"`, `user.id` in span attributes replaced, email and name dropped) to match
the backend. Trigger it from **Settings → Sync now**, `npm run sync`, or a scheduler calling
`GET /api/cron/sync` with `Authorization: Bearer $CRON_SECRET`.

## Why these choices

- **Plain SQL + `pg`** instead of an ORM: the schema, constraints, triggers and queries are
  visible and reviewable in one place.
- **`openid-client`** instead of an auth framework: the OIDC flow (PKCE, nonce, tenant check,
  account linking) is explicit, which is the point of the project.
- **Server-side sessions** instead of JWTs: deprovisioning has to revoke access instantly.
- **Server-side masking**: a screen recording or "view source" can't leak what was never sent.
- **Pull sync**: the Firebase backend doesn't need to know where the console runs.
- **Traces in the same pull**, not an OTLP collector or a tracing vendor: no extra credentials
  or infrastructure, and every trace joins to its cost by request id. At much larger volume,
  raw spans would move to a tracing backend and only summaries would stay here.
