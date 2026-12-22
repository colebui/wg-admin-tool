# Performance (OpenTelemetry traces)

The **Performance** screen shows how long each step of a World Guide guide takes, where it fails,
and which users waited longest. It is built on **OpenTelemetry traces** emitted by the World Guide
backend: one trace per guide request, one span per pipeline step, with the
[GenAI semantic conventions](https://opentelemetry.io/docs/specs/semconv/) on the Claude span.

![Performance screen in dark mode](screenshots/performance-dark.png)

Backend side (what is traced, attributes, privacy, why this export path):
[world-tour-guide `docs/tracing.md`](https://github.com/colebui/world-tour-guide/blob/main/docs/tracing.md).

## Data flow

```mermaid
flowchart LR
  App["World Guide app"] --> Fn["getPlaceContent /<br/>streamPlaceContent"]
  Fn -- "OTel SDK: span per step<br/>one Firestore write per request" --> FS[("Firestore<br/>traces/{traceId}")]
  FS --> API["adminApi<br/>GET /traces"]
  API -- "pulled with usage and audit<br/>every 15 min" --> Sync["syncWorldGuide()"]
  Sync --> PG[("Postgres<br/>traces + trace_spans")]
  PG --> UI["/performance<br/>/performance/[traceId]"]
  PG -. "request_id" .- Usage[("usage_events")]
```

- **Same path as spend data.** Traces ride the existing pull sync (`traces` stream, cursor paged,
  idempotent by trace id). No extra credentials, collector or vendor account.
- **Joined to cost.** The root span carries `wg.request_id`, the same id as the guide's
  `usage_events` rows, so every trace shows what it cost and the slow-requests table has a cost
  column.
- **Older backend? No problem.** If adminApi answers `404` for `/traces`, the sync records
  "backend not deployed" for that stream (Settings shows it) and the other streams still succeed.

## What the screen shows

| Section | Question it answers | Query (`src/lib/traces.ts`) |
|---|---|---|
| Stat tiles | How slow is a new guide (p95, median, time to first words), how often do requests fail, how much is served from cache? | `perfSummary` |
| New guide latency | Did latency change, and when? Daily p95 and median of successful cache misses, with a crosshair tooltip. | `dailyLatency` |
| By step | Which step is slow, which one fails? p95, median, calls and failure rate per `wg.step`. | `stepStats` |
| Anatomy of a typical new guide | Where does the time go? Median start and duration of each step, drawn as one waterfall (photos and narration run in parallel). | `typicalGeneration` |
| Top failures | What breaks most? The leaf-most failing span per step and `error.type`, linked to the latest example. | `topFailures` |
| Slowest / Failed requests | Who waited longest, and what failed? With user (masked), cost and status. | `slowTraces` |

**A trace** (`/performance/[traceId]`) is a waterfall of every span, nested by parent. Open a row
to see its attributes (`gen_ai.usage.input_tokens`, `http.response.status_code`, `error.type`…) and
events (`exception`, `gen_ai.first_chunk`). Below it, the guide's paid calls from `usage_events`.

![A trace with the model call's span open](screenshots/trace-dark.png)

The user page also gets a **Speed** card: that user's median and p95 and their slowest requests.

### Definitions

- **New guide** = cache miss (`wg.cache = miss`). Latency percentiles use successful ones only, so
  a 75 s model timeout shows up as a failure, not as a latency spike.
- **Failed** = the root span has `ERROR` status (5xx, or a streamed request whose generation
  failed after the 200). A best-effort step can fail without failing the request: Wikipedia
  timeouts and ElevenLabs 429s are counted per step and listed in Top failures.
- **Hit a limit** = 401/402/429. The free tier and rate limiter working as designed; these are
  not errors.
- **By step** counts only the root's direct children (`depth = 1`). Spans inside a step (HTTP
  calls, firebase-admin's own `DocumentReference.Get` / `Transaction.*` spans) appear in a
  trace's waterfall but aren't double counted.
- "vs prior" compares with the previous window of the same length, and is hidden when that
  window has fewer than 20 generations.

## Privacy and access

- New permission **`traces:read`** (viewer and up). Viewers see everything masked.
- Users, emails and uids are masked like everywhere else. A place id next to a person says where
  they were, so **place ids are masked too**: in the trace header, in `wg.place_id`, and inside
  `url.path` (`/v1/places/***p3I0`). `user.id` in span attributes is masked as an id.
- Opening a trace is audited (`trace.view`, with the uid and whether it was masked), like
  opening a user.
- On `account.delete` the console rewrites the user's traces to `uid = 'deleted'` and replaces
  `user.id` in span attributes, matching what the backend does.

## Schema (`db/migrations/002_traces.sql`)

```mermaid
erDiagram
  traces ||--o{ trace_spans : has
  traces }o--o{ usage_events : "request_id"
  traces { text trace_id PK; timestamptz occurred_at; text route; text status; int status_code; float duration_ms; text uid; text request_id; text cache; text tier; text model; int span_count; int error_count }
  trace_spans { text trace_id PK; text span_id PK; text parent_span_id; text name; text kind; text step; int depth; float start_offset_ms; float duration_ms; text status; jsonb attributes; jsonb events }
```

Percentiles are computed in Postgres with `percentile_cont`; per-step stats use the
`(step, depth)` index. At World Guide's size this is instant; at millions of spans you'd roll
spans up into a daily table or move the raw spans to a tracing backend and keep only summaries
here.

## Demo data

`npm run db:reset` seeds 60 days of fictional traces built from the seeded usage rows
(`scripts/trace-gen.ts`), so every generated guide's trace has matching user, place, tier, token
counts and cost. It also adds cache hits, free-tier rejections, Wikipedia timeouts, ElevenLabs
429s, failed model calls, and a two-day "the model was slow" incident about 11 days ago that shows
on the latency chart.

For a demo database that was seeded before tracing existed:

```bash
DATABASE_URL=postgres://…/wga_demo npm run demo:traces          # adds them
DATABASE_URL=postgres://…/wga_demo npm run demo:traces -- --clear
```

It refuses to run unless the database name contains `demo` (or you pass `--force`), so fictional
traces can't end up next to real ones. Demo traces carry the service revision
`world-guide-functions-00042-demo`, which is what `--clear` deletes.

## Tests

- `tests/traces.test.ts`: real traces captured from the backend in the Firebase emulator
  (`tests/fixtures/traces.json`) go through sync and every query; demo traces line up with cost;
  masking of uids and place ids; duration formatting.
- `tests/sync.test.ts`: traces stream paging and idempotency, anonymisation on account delete,
  and a backend without `/traces` not failing the sync.
- `e2e/console.spec.ts`: a viewer opens Performance and a trace, opens the Claude span, and no
  unmasked email appears on either page.
