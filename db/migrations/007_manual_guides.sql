-- Guides made by hand: what each batch of texts made and cost. The scripts that write a batch ask Claude
-- themselves, so usage_events has nothing about it. They hand this in with the texts, and the backend passes it
-- on (adminApi GET /guides/batches, contract in world-tour-guide docs/usage-and-audit.md).
create table guide_batches (
  id              text primary key,            -- the name of the folder it was made in
  started_at      timestamptz,                 -- when its first and its last guide was written
  ended_at        timestamptz not null,
  guides          integer not null,            -- handed in
  left_out        integer not null default 0,  -- whole guides that weren't handed in
  failed          integer not null default 0,  -- replies that were paid for and can't be used
  cost_usd        numeric(12, 6) not null,     -- all of it, failed ones and looking places up included
  model           text,
  prompt_version  text,
  cities          jsonb not null default '[]', -- [{ "city": "Lisbon, Portugal", "guides": 64 }], the most first
  synced_at       timestamptz not null default now()
);

-- As for every table the pages read (006_discover_and_speed.sql).
create trigger bump_data_version before insert or update or delete or truncate on guide_batches
  for each statement execute function bump_data_version();
