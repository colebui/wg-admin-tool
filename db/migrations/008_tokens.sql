-- What everyone used of their monthly tokens, and how many each action takes (World Guide's adminApi
-- GET /tokens and GET /token-prices). The backend counts them and stops people at their limit. The console
-- shows where they stand, and asks the backend when someone should get another limit.

create table token_months (
  uid              text not null,
  month            text not null check (month ~ '^\d{4}-\d{2}$'), -- UTC
  used             numeric(14,3) not null default 0,  -- the larger of the tokens and the real cost in cents
  token_limit      numeric(14,3) not null,
  cost_usd         numeric(14,6) not null default 0,  -- without Google's free calls, so less than usage_events adds up to
  saved_usd        numeric(14,6) not null default 0,  -- what the answers that were there already would have cost
  limit_reached_at timestamptz,
  updated_at       timestamptz,
  days             jsonb not null default '{}',       -- { "2026-12-26": tokens }, without searches of areas and venues
  actions          jsonb not null default '{}',       -- { "guide": { new, saved, tokens, costUsd, savedUsd } }
  synced_at        timestamptz not null default now(),
  primary key (uid, month)
);
create index token_months_month on token_months (month, used desc);

create table token_prices (
  action   text primary key,
  position integer not null,
  label    text not null,
  tokens   numeric(14,3) not null,
  usd      numeric(14,6) not null,  -- what it costs on average
  basis    text                     -- where that average comes from, in a sentence
);

create trigger bump_data_version before insert or update or delete or truncate on token_months
  for each statement execute function bump_data_version();
create trigger bump_data_version before insert or update or delete or truncate on token_prices
  for each statement execute function bump_data_version();

-- The console's own budget for a person only ever turned a badge red. The backend's limit replaces it.
alter table app_users drop column monthly_budget_usd;
