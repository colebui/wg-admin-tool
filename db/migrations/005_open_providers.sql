-- World Guide keeps adding data sources (trending places, local events), and each paid one shows up
-- in /usage as a new provider. A fixed list here made the whole sync stop on the first unknown name,
-- so the console now stores whatever the backend reports and labels unknown ones as they are.
alter table usage_events drop constraint usage_events_provider_check;
alter table usage_events add constraint usage_events_provider_check check (provider <> '');

-- Same for sync streams: the list lives in src/lib/worldguide.ts.
alter table sync_state drop constraint sync_state_stream_check;
