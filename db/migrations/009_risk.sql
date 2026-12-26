-- How much each account looks like a bot, or like someone who gets around the limits (World Guide's adminApi
-- GET /risk). The backend works it out from what it saw, with points that only it and this database have. The console
-- shows it, and nothing else goes by it yet: nobody is checked, blocked or banned because of their score.

create table risk_scores (
  uid             text primary key,
  seen_at         timestamptz not null,              -- the last request for a guide or a plan
  score           float8 not null,                   -- 0 to 100, as of today
  level           text not null,                     -- what it would lead to: none, check, block or review
  reasons         jsonb not null default '[]',       -- [{ sign, points, text, on }], the most points first
  highest_score   float8 not null,                   -- the highest of the last four weeks
  highest_level   text not null,
  highest_reasons jsonb not null default '[]',
  highest_on      date not null,
  synced_at       timestamptz not null default now()
);
create trigger bump_data_version before insert or update or delete or truncate on risk_scores
  for each statement execute function bump_data_version();

-- The same for all accounts of one person, who share the free days and a month's tokens. The backend makes it from the
-- Apple Account they come with. It leads to someone like their id does, so no page shows it.
alter table app_users add column person text;
create index app_users_person on app_users (person) where person is not null;
