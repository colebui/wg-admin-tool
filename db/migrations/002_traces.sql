-- OpenTelemetry traces from the World Guide backend (adminApi GET /traces).
-- Contract: colebui/world-tour-guide docs/tracing.md. One row per guide request, one row per span.

alter table sync_state drop constraint sync_state_stream_check;
alter table sync_state add constraint sync_state_stream_check check (stream in ('users', 'usage', 'audit', 'traces'));

create table traces (
  trace_id       text primary key,          -- OpenTelemetry trace id (32 hex chars)
  occurred_at    timestamptz not null,      -- root span start
  name           text not null,             -- e.g. "POST /getPlaceContent"
  route          text,
  status         text not null check (status in ('ok', 'error')),
  status_code    integer,                   -- HTTP status; SSE failures stay 200 with status = 'error'
  duration_ms    double precision not null,
  uid            text,                      -- Firebase uid, 'deleted' after account deletion
  request_id     text,                      -- joins to usage_events.request_id (cost of this trace)
  place_id       text,
  cache          text check (cache in ('hit', 'miss')),
  tier           text,
  model          text,
  span_count     integer not null default 0,
  error_count    integer not null default 0,
  service_revision text,
  anonymized_at  timestamptz,
  synced_at      timestamptz not null default now()
);
create index traces_time_idx on traces (occurred_at);
create index traces_uid_time_idx on traces (uid, occurred_at);
create index traces_request_idx on traces (request_id);

create table trace_spans (
  trace_id         text not null references traces (trace_id) on delete cascade,
  span_id          text not null,
  parent_span_id   text,
  name             text not null,
  kind             text not null,
  step             text,                    -- wg.step: auth, metering, cache, places, wikipedia, llm, photos, tts, storage
  depth            integer not null,        -- 0 = root, 1 = pipeline step, 2+ = inside a step
  start_offset_ms  double precision not null,
  duration_ms      double precision not null,
  status           text not null check (status in ('ok', 'error', 'unset')),
  status_message   text,
  attributes       jsonb not null default '{}',
  events           jsonb not null default '[]',
  primary key (trace_id, span_id)
);
-- Per-step stats only read depth-1 spans.
create index trace_spans_step_idx on trace_spans (step, depth);

-- Cost per trace joins usage rows on request_id.
create index if not exists usage_events_request_idx on usage_events (request_id);
