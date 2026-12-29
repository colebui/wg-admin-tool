-- What people do in the app, step by step, so that the Funnels page can show where they stop during their free days
-- (World Guide's adminApi GET /journeys; what each step means is in its docs/funnels.md).
--
-- A journey is what happened in the app on one iPhone since it was first opened. It goes by a random number that the
-- app made up. Neither the backend nor this database knows whose it is, a step never says which place, list or words it
-- was about, and the only date is the day of the first step. All times count from there.

create table journeys (
  id         text primary key,
  began      text not null,       -- new, back (installed again), update (had the app before it took note of steps) or signed_out
  started_on date not null,       -- UTC
  release    text                 -- of the app, when it last sent something
);
create index journeys_started_on on journeys (started_on);

create table journey_steps (
  journey    text not null references journeys (id) on delete cascade,
  n          integer not null,    -- 1 for the first one
  at_seconds integer not null,    -- since the first one
  visit      integer not null,    -- goes up when someone comes back after half an hour or more
  day        integer not null,    -- 0 on the day of the first one, by the phone's calendar
  used       integer,             -- free days used by then, or null when the app didn't know yet
  screen     text,                -- where in the app it happened, like map
  step       text not null,       -- like search.submitted
  detail     text,                -- one of the app's own words, or a number: walk for the way to get there, 50 for half of a guide
  primary key (journey, n)
);
create index journey_steps_step on journey_steps (step, journey, n);

create trigger bump_data_version before insert or update or delete or truncate on journeys
  for each statement execute function bump_data_version();
create trigger bump_data_version before insert or update or delete or truncate on journey_steps
  for each statement execute function bump_data_version();
