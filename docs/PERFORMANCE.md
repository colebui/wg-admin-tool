# Performance

Two things are measured here: how long people wait for World Guide, on the **Performance** screen, and
[how fast the console itself is](#how-fast-the-console-is).

The screen is built on **OpenTelemetry traces** from the World Guide backend: one trace per request, one
span per step, with the [GenAI semantic conventions](https://opentelemetry.io/docs/specs/semconv/) on the
Claude span. The phone adds what only it can see: the time from a tap to the screen.

![Performance screen in dark mode](screenshots/performance-dark.png)

Backend side (what is traced, attributes, privacy, why this export path):
[world-tour-guide `docs/tracing.md`](https://github.com/colebui/world-tour-guide/blob/main/docs/tracing.md).

## Data flow

```mermaid
flowchart LR
  App["World Guide app"] -- "every request" --> Fn["Backend"]
  App -- "how long a tap took" --> Fn
  Fn -- "OTel SDK: span per step<br/>one Firestore write per request" --> FS[("Firestore<br/>traces, app_timings")]
  FS --> API["adminApi<br/>GET /traces, GET /timings"]
  API -- "pulled with usage and audit<br/>every 15 min" --> Sync["syncWorldGuide()"]
  Sync --> PG[("Postgres<br/>traces, trace_spans, app_timings")]
  PG --> UI["/performance<br/>/performance/[traceId]"]
  PG -. "request_id" .- Usage[("usage_events")]
  Browser["This console in a browser"] -- "click to page, POST /api/timings" --> PT[("page_timings")]
  PT --> UI
```

- **Same path as spend data.** Traces and timings ride the existing pull sync (cursor paged, idempotent
  by id). No extra credentials, collector or vendor account.
- **Joined to cost.** The root span carries `wg.request_id`, the same id as the guide's
  `usage_events` rows, so a trace shows what it cost and the slow-requests table has a cost column.
- **Older backend? No problem.** If adminApi answers `404` for a stream, Settings shows "Not in the live
  backend yet" for it, and the others still succeed.

## What the screen shows

| Section | Question it answers | Query |
|---|---|---|
| Stat tiles | How long until a new guide's text is there (median, p95)? How often is it there already, because the guide is saved or its text was written ahead? How often do requests fail? | `perfSummary` |
| Before and now: the backend | How much faster is the newest release than the backend before releases were recorded? Per part of a guide, against a goal of 10x. | `guideSpeed` |
| Before and now: on the phone | The same from a person's side: tap to first words, to photos, to the whole guide, Listen to sound, with network and drawing included. | `appSpeed` |
| New guides, day by day | Did it change, and when? Daily p95 and median, with a line where a release went live. | `dailyLatency` |
| By step | Which step is slow, which one fails? p95, median, calls and failure rate per `wg.step`, for guides only. | `stepStats` |
| Anatomy of a typical new guide | Where does the time go? Median start and duration of each step on the newest release, as one waterfall. | `typicalGeneration` |
| Top failures | What breaks most? The leaf-most failing span per step and `error.type`, linked to the latest example. Requests that were turned away (401, 402 and 429) don't count. | `topFailures` |
| Every kind of request | How do the map, search, Walk mode and trip planner requests do? New routes show up by themselves. | `routeStats` |
| Slowest / Failed requests | Who waited longest, and what failed? With user (masked), cost and status. | `slowTraces` |
| This dashboard | How long do this console's own pages take for the people using it? | `pageSpeed` |

The queries are in `src/lib/traces.ts` and `src/lib/speed.ts`.

**A trace** (`/performance/[traceId]`) is a waterfall of every span, nested by parent, with the moments
the reader got something above it. Open a row to see its attributes (`gen_ai.usage.input_tokens`,
`http.response.status_code`, `error.type`…) and events (`exception`, `gen_ai.first_chunk`). Below it, the
guide's paid calls from `usage_events`.

![A trace with the model call's span open](screenshots/trace-dark.png)

The user page also gets a **Speed** card: that user's median and p95 and their slowest requests.

### Before and now

- **Moments, not totals.** A request can go on after the reader has everything: saving, the last
  recordings. So releases are compared on when the first words, the photos, the start of the narration
  and all the text were there (`first_words_ms`, `photos_ms`, `first_audio_ms`, `complete_ms`).
- The backend reports those moments from release 2.1.0 on. For older traces they are worked out from the
  spans, by the same rules in `milestonesOf()` and in migration 006: a streamed guide's text arrived while
  the AI was writing it, and its photos and narration came with the last message.
- **Texts written ahead have their own lines.** Thousands of guides had their text written before anyone
  asked. The first person to open one of those places gets it at once, and only the narration is new. Mixed
  with the guides that Claude writes on the spot, they would make those look faster than they are. They are
  held against a new guide on the old backend, because that is what this person had to wait for.
- **10x, or why not.** Each line says whether it is 10 times shorter. If it isn't, and Claude or the voice alone
  needs longer than the goal, it says that: nothing on World Guide's side can go below the time Claude takes
  for its first word or for writing the guide, or the voice for the first sentences. These floors are measured
  in the same traces.
- Fewer than 20 requests on the new release: no verdict yet.
- On the phone, a guide it already had and one it had to ask for are separate lines. Mixed, a week with
  more of the first would look like faster code.

### Definitions

- **Saved** = the guide was there already (`wg.cache = hit`).
- **Written ahead** = there was no guide yet, but its text was waiting (`wg.cache = miss`, and the trace names no
  `model`). Claude isn't asked, so such a guide has no Claude row in `usage_events` either.
- **New** = every other cache miss: Claude wrote the text. Percentiles use successful ones only, so a model
  timeout shows up as a failure, not as a latency spike.
- **Read along** = the guide was being written for another request at that moment (`wg.cache = along`). It says
  nothing about how long a new guide takes, because nobody knows how much was there already. So it counts as a
  request, but not in the figures for new or saved guides.
- **Failed** = the root span has `ERROR` status (5xx, or a streamed request whose generation
  failed after the 200). A best-effort step can fail without failing the request: Wikipedia
  timeouts and ElevenLabs 429s are counted per step and listed in Top failures.
- **Hit a limit** = 401/402/429. The free tier and rate limiter working as designed; these are
  not errors. Reaching a spending ceiling (503) is one, on purpose: people are being turned away.
- **By step** counts only the root's direct children (`depth = 1`). Spans inside a step (HTTP
  calls, firebase-admin's own `DocumentReference.Get` / `Transaction.*` spans) appear in a
  trace's waterfall but aren't double counted.
- **7, 30 and 90 days** are whole UTC days, today included. "vs prior" compares with the same number of days
  before them, up to the same time of day, so a day that has only begun isn't compared with a full one. It is
  hidden when that window has fewer than 20 generations.

## Privacy and access

- Permission **`traces:read`** (viewer and up). Viewers see everything masked.
- Users, emails and uids are masked like everywhere else. A place id next to a person says where
  they were, so **place ids are masked too**: in the trace header, in `wg.place_id`, and inside
  `url.path` (`/v1/places/***p3I0`). So is the title of a Wikipedia article in there, which the backend
  kept before release 2.1.0. `user.id` in span attributes is masked as an id, and so is one in the middle of
  an error (`No document to update: …/documents/users/***gXar`).
- Requests that say where someone is (map pins, Walk mode, what's nearby) arrive without who it was.
- **Forgotten after 30 days.** World Guide's privacy policy promises that by then the record of a request no
  longer says who asked or for which place, and the backend deletes its copy. So every sync takes the user,
  the place and the request id out of traces that old (`forgetOldTraces()`), and of their spans everything
  but a short list of attributes: step, service, sizes, outcome. Times and errors stay, so releases can still
  be compared. What phones measured has no user or place, and is deleted after 90 days.
- Opening a trace is audited like opening a user: `trace.view`, with the trace id and whether it was
  masked, but not whose trace it was. The audit log can't forget, so it would outlast the 30 days.
- On `account.delete` the console rewrites the user's traces to `uid = 'deleted'`, like the backend, and
  takes the id out of their spans: from `user.id`, and from errors that name it.
- `page_timings` holds a page pattern (`/users/[uid]`), a time and a date. Not whose page, and not who.

## Schema (`002_traces.sql`, `006_discover_and_speed.sql`)

```mermaid
erDiagram
  traces ||--o{ trace_spans : has
  traces }o--o{ usage_events : "request_id"
  traces { text trace_id PK; timestamptz occurred_at; text route; text status; int status_code; float duration_ms; text uid; text request_id; text cache; text tier; text model; text service_release; float first_words_ms; float photos_ms; float first_audio_ms; float complete_ms; timestamptz forgotten_at }
  trace_spans { text trace_id PK; text span_id PK; text parent_span_id; text name; text kind; text step; int depth; float start_offset_ms; float duration_ms; text status; jsonb attributes; jsonb events }
  app_timings { text id PK; timestamptz occurred_at; text action; float duration_ms; text release; text cache; text network }
  page_timings { bigint id PK; timestamptz occurred_at; text page; text kind; float duration_ms }
```

Percentiles are computed in Postgres with `percentile_cont`; per-step stats use the
`(step, depth)` index. At World Guide's size this is instant; at millions of spans you'd roll
spans up into a daily table or move the raw spans to a tracing backend and keep only summaries
here.

## How fast the console is

The December 2026 rebuild aimed for 10x. This is what came out, on the same computer, database and
browser: the median of 30 requests and 20 clicks per page, before (commit `76ab4b5`) and after.

| Page | Click to page, before | after | | Server, before | after |
|---|--:|--:|--:|--:|--:|
| Overview | 222 ms | **36 ms** | 6.2x | 41 ms | 21 ms |
| Users | 159 ms | **37 ms** | 4.3x | 38 ms | 20 ms |
| One user | 261 ms | **120 ms** | 2.2x | 38 ms | 26 ms |
| Performance | 274 ms | **45 ms** | 6.1x | 112 ms | 27 ms |
| One trace | 149 ms | **61 ms** | 2.4x | 25 ms | 26 ms |
| Audit | 183 ms | **39 ms** | 4.7x | 31 ms | 18 ms |
| Admins | 155 ms | **31 ms** | 5.0x | 18 ms | 18 ms |
| Settings | 109 ms | **27 ms** | 4.0x | 13 ms | 14 ms |
| Discover (new) | | **35 ms** | | | 21 ms |
| Connections (new) | | **33 ms** | | | 18 ms |

**Click to page** runs from the click to the first frame with the new page in it. **Server** runs from the
request to the last byte.

### What made the difference

- **The page is there before the click.** Links fetch their page when a pointer or the keyboard reaches
  them (`FastLink`). One user and one trace are the exception, and it shows in the table: opening them is
  written to the audit log, and pointing at a name must not count as looking at it.
- **A page that was open is still there.** The browser keeps it and shows it at once. A copy that is more than
  a minute old is replaced right after, without anyone waiting for it (`KeepFresh`), and stays if the server
  doesn't answer. Replacing one also makes the browser forget the others, so the next of those is asked for again.
- **No crossfade between pages.** It doubled the wait. Pages now switch at once, like tabs in an iOS app.
  Only a user's avatar still moves, from the list into their page.
- **Queries run once per change of the data.** Results stay in the server's memory until the data's
  version number changes. Postgres raises that number in the same transaction as the change, and it starts at
  the clock, so a database that was reset can't repeat an old one. There is no expiry time to choose
  (`src/lib/cache.ts`). What doesn't raise the number is asked for every time: sign-ins, SCIM calls, roles,
  the audit log and these page times.
- **One question to the database before the page.** Session, role, privacy mode and that version number
  come in a single round trip.
- **Less to send.** The audit log's page went from 308 to 115 KB, because an entry's details are only
  put together when it is opened. The search panel loads once the page is idle.
- **Long lists begin short.** A big city has 400 events in a week, so each day of Discover's Events begins
  with 15 of them and a button for more. With 1,652 events in four cities it opens 114 ms after the click,
  before that 835 ms, and the server is done after 52 ms instead of 255.

### Why it isn't 10x

A tenth of the old click is 11 to 27 ms. That is less than what is left when nothing is fetched at all:

- Going back to a page the browser still has takes 26 to 37 ms, with no request to the server. Of that,
  10 to 18 ms is React building the page and 6 to 17 ms is the browser working out styles and layout.
  Then it waits for the screen's next refresh, up to 17 ms at 60 a second.
- On the server a tenth would be 1 to 11 ms. Next.js needs 13 ms for a page with nearly nothing on it
  and no question to the database (`/forbidden`).

Less than that would take smaller pages, not faster code. Anything up to about 100 ms
[feels instant](https://www.nngroup.com/articles/response-times-3-important-limits/), and every tab is
now well below it.

### Measure it again

```bash
npm run build && npm start
npm run measure                 # every page of a console with demo sign-in, takes under two minutes
```

Run it with nothing else going on. The table above took `-- --clicks 20`. To compare versions, check the other one out into its own folder,
start it on another port against the same database, and pass `--base http://localhost:3100`.

In daily use the console times itself: `SpeedMeter` reports every page opened, from the click to the
drawn page, and the last 30 days are at the bottom of the Performance screen. On demo data those numbers
are made up like the rest, and the public demo doesn't store what its visitors' browsers report.

## Demo data

`npm run db:reset` seeds 60 days of fictional traces built from the seeded usage rows
(`scripts/trace-gen.ts`), so every generated guide's trace has matching user, place, tier, token
counts and cost. It also adds saved guides, free-tier rejections, Wikipedia timeouts, ElevenLabs
429s, failed model calls, the small requests behind the map, and a two-day "the model was slow" incident
about 11 days ago that shows on the latency chart. The last 8 days run on release 2.1.0, so there is a
before and a now, and since 6 days ago some guides have a text that was written ahead. How long each step takes
is made up, but near what World Guide measured until the evening of December 25, 2026. Since then Claude thinks
longer, so all the text of a real new guide is there after about half a minute.

For a demo database that was seeded before tracing existed:

```bash
DATABASE_URL=postgres://…/wga_demo npm run demo:traces          # adds them
DATABASE_URL=postgres://…/wga_demo npm run demo:traces -- --clear
```

It refuses to run unless the database name contains `demo` (or you pass `--force`), so fictional
traces can't end up next to real ones. Demo traces carry a service revision that ends in `-demo`, and the
paid calls that come with them an id that starts with `demo-trace-`. That is what `--clear` deletes.

## Tests

- `tests/traces.test.ts`: real traces captured from the backend in the Firebase emulator
  (`tests/fixtures/traces.json`) go through sync and every query; demo traces line up with cost; a guide
  whose text was written ahead never counts as a new one; masking of uids and place ids; duration formatting.
- `tests/speed.test.ts`: before and now, the verdicts and their floors, texts written ahead on their own lines,
  phone timings by cache, and what a browser may report about a page.
- `tests/sync.test.ts`: paging and idempotency of every stream, the moments worked out for older traces
  (the code and the migration agree), anonymisation on account delete, forgetting after 30 days, and a
  backend without a stream not failing the sync.
- `e2e/`: a viewer opens Performance and a trace, opens the Claude span, and no unmasked email appears;
  a request whose error names a user doesn't show who; every chart is also a table and can be read with the
  keyboard.
