-- World Guide writes guides and trip plans with Claude since December 2026, so its usage rows can
-- have provider 'anthropic'. Without this, the sync fails on the first such row.
alter table usage_events drop constraint usage_events_provider_check;
alter table usage_events add constraint usage_events_provider_check
  check (provider in ('anthropic', 'openai', 'elevenlabs', 'google'));
