-- Trending places, local events, walking alerts, background jobs and speed measurements.
-- Everything mirrored from World Guide's adminApi can be deleted and pulled again; what the console
-- owns itself is marked "console".

-- ---------- Discover ----------

-- Places gaining attention (adminApi GET /hot). Each sync replaces the whole list.
create table hot_places (
  id             text primary key,
  place_id       text,                      -- Google place id
  name           text not null,
  city           text,
  category       text,                      -- food, nightlife, museums, ... as in the app
  score          double precision not null, -- 0 to 100
  level          text,                      -- warming_up, hot, on_fire, or none: known, but off the meter
  week_pct       double precision,          -- change in readers against the weeks before
  month_pct      double precision,
  reasons        text[] not null default '{}',
  signals        jsonb not null default '[]', -- [{ source, label, value }]
  source_name    text,
  source_url     text,                      -- http(s) only, checked when stored
  first_seen_at  timestamptz,
  computed_at    timestamptz not null,
  expires_at     timestamptz,               -- the app stops showing it here
  synced_at      timestamptz not null default now()
);
create index hot_places_score_idx on hot_places (score desc);

-- Console: one score per place and day. The backend only knows today's score, so the history line
-- is built from what each sync saw.
create table hot_place_days (
  id     text not null,
  day    date not null,
  score  double precision not null,
  primary key (id, day)
);

-- What's on at places (adminApi GET /local-events). Each sync replaces the whole list.
create table local_events (
  id                text primary key,
  place_id          text,
  place_name        text not null,
  city              text,
  title             text not null,
  category          text,
  recurrence        jsonb not null,         -- { kind: weekly, weekday, startTime, endTime } or { kind: once, date, lastDate?, weekdays?, ... }
  time_zone         text,
  source            text,
  source_name       text,
  source_url        text,                   -- http(s) only, checked when stored
  confidence        double precision,       -- 0 to 1
  last_verified_at  timestamptz,
  expires_at        timestamptz,
  hidden            boolean not null default false,
  synced_at         timestamptz not null default now()
);

-- Walk mode's anonymous daily totals (adminApi GET /alert-stats). No uid, place or location.
create table alert_days (
  day         date primary key,             -- UTC
  updated_at  timestamptz,
  users_on    integer not null default 0,
  sessions    integer not null default 0,
  minutes_on  integer not null default 0,
  muted       integer not null default 0,
  sent        jsonb not null default '{}',  -- { favorite, popular, hot, event }
  opened      jsonb not null default '{}',
  ended       jsonb not null default '{}',  -- { user, timer }
  settings    jsonb not null default '{}',  -- { distance: { near, medium, far }, frequency, quietHours, autoOff, sources }
  synced_at   timestamptz not null default now()
);

-- Runs of the backend's background searches and counts (adminApi GET /jobs).
create table job_runs (
  id             text primary key,
  job            text not null,             -- area, sights, articles, events, venue_events
  occurred_at    timestamptz not null,
  duration_ms    double precision not null default 0,
  ok             boolean not null,
  items_read     integer not null default 0,
  items_written  integer not null default 0,
  cost_usd       numeric(14, 6) not null default 0,
  error          text,
  synced_at      timestamptz not null default now()
);
create index job_runs_job_time_idx on job_runs (job, occurred_at desc);

-- ---------- Speed ----------

-- What people waited for on the phone (adminApi GET /timings). No uid or place.
create table app_timings (
  id           text primary key,
  occurred_at  timestamptz not null,
  action       text not null,               -- launch_to_pins, tap_to_first_words, tap_to_guide, listen_to_sound, ...
  duration_ms  double precision not null,
  release      text,                        -- app release; null = before releases were recorded
  cache        text,                        -- hit or miss
  network      text,                        -- wifi, cellular, ...
  synced_at    timestamptz not null default now()
);
create index app_timings_action_time_idx on app_timings (action, occurred_at);

-- When a reader got each part of a guide, in ms from the start of the request, and which backend
-- release served it. A trace's total can include work after the reader already has the text, so
-- releases are compared on these.
alter table traces add column service_release text;
alter table traces add column first_words_ms double precision;
alter table traces add column photos_ms double precision;
alter table traces add column first_audio_ms double precision;  -- narration can start
alter table traces add column complete_ms double precision;     -- all the text

-- Console: when it took the person and the place out of a trace, 30 days after the request.
alter table traces add column forgotten_at timestamptz;

-- Turned away (out of free days, too fast, not signed in), so no guide was read or made.
update traces set cache = null where status_code between 400 and 499;

-- Traces stored before this migration: work the same numbers out from their spans, by the same rules
-- as milestonesOf() in src/lib/worldguide.ts.
with marks as (
  select t.trace_id, t.cache, t.duration_ms, t.route = '/streamPlaceContent' as streamed,
         (select min((e->>'offsetMs')::float8) from trace_spans s, jsonb_array_elements(s.events) e
           where s.trace_id = t.trace_id and s.depth = 0 and e->>'name' = 'wg.first_byte') as first_byte,
         (select min((e->>'offsetMs')::float8) from trace_spans s, jsonb_array_elements(s.events) e
           where s.trace_id = t.trace_id and s.step = 'llm' and e->>'name' = 'gen_ai.first_chunk') as first_chunk,
         (select max(s.start_offset_ms + s.duration_ms) from trace_spans s
           where s.trace_id = t.trace_id and s.step = 'llm' and s.depth = 1 and s.status <> 'error') as written,
         exists (select 1 from trace_spans s where s.trace_id = t.trace_id and s.step = 'photos' and s.depth = 1 and s.status <> 'error') as photos,
         exists (select 1 from trace_spans s where s.trace_id = t.trace_id and s.step = 'tts' and s.depth = 1 and s.status <> 'error') as audio
    from traces t where t.status = 'ok' and t.cache is not null
)
update traces t set
  first_words_ms = coalesce(case when m.cache = 'miss' and m.streamed then m.first_chunk end, m.first_byte, m.duration_ms),
  complete_ms    = coalesce(case when m.cache = 'hit' then m.first_byte when m.streamed then m.written end, m.duration_ms),
  photos_ms      = case when m.cache = 'miss' and m.photos then m.duration_ms end,
  first_audio_ms = case when m.cache = 'miss' and m.audio then m.duration_ms end
from marks m where m.trace_id = t.trace_id;

-- Read the last 30 days of traces once more: the release that served them wasn't kept until now.
update sync_state set cursor = null where stream = 'traces';

-- Console: how long its own pages take for the people using it. Page pattern and time only, no admin.
create table page_timings (
  id           bigserial primary key,
  occurred_at  timestamptz not null default now(),
  page         text not null,               -- route pattern, like /users/[uid]
  kind         text not null check (kind in ('load', 'navigate')),
  duration_ms  double precision not null
);
create index page_timings_time_idx on page_timings (occurred_at);

-- ---------- Console settings and cache ----------

-- Console: small settings, one row each. "demo_data" marks a database filled by the demo seed, and is
-- the only thing that lets the demo personas sign in, so they can never open real data.
create table console_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Console: goes up in the same transaction as any change to the tables the dashboards read. Pages
-- keep query results in memory for as long as this number stays the same. "Before" the statement, so that
-- everyone who changes something holds this row first: a sync and an editor would otherwise each hold rows
-- the other needs, and Postgres would cancel one of them.
create table data_version (
  only_row  boolean primary key default true check (only_row),
  version   bigint not null default 1
);
-- It starts at the clock, so a database that was reset while the console runs never repeats a number.
insert into data_version (version) values ((extract(epoch from now()) * 1000)::bigint);

create function bump_data_version() returns trigger language plpgsql as $$
begin
  update data_version set version = version + 1;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['app_users', 'usage_events', 'app_audit_events', 'traces', 'trace_spans', 'sync_state', 'hot_places',
    'hot_place_days', 'local_events', 'alert_days', 'job_runs', 'app_timings', 'console_settings'] loop
    execute format('create trigger bump_data_version before insert or update or delete or truncate on %I
      for each statement execute function bump_data_version()', t);
  end loop;
end $$;

-- ---------- Audit log ----------

-- An entry's hash covers names that privacy mode hides. Without this random part, which is never shown,
-- someone could try out names until one gives the hash on the page. Older entries don't have it.
alter table audit_log add column salt text;

-- "users" is read in full on every sync, so its running total counted the same people again and again.
update sync_state set rows_total = (select count(*) from app_users) where stream = 'users';
