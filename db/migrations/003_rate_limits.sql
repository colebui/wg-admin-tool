-- Fixed-window rate limits for the public demo. `key` is an HMAC of the visitor's IP (never the IP
-- itself) plus the bucket name, so nothing here identifies a visitor. Old windows are pruned as we go.
create table if not exists rate_limits (
  key          text        not null,
  window_start timestamptz not null,
  hits         integer     not null default 0,
  primary key (key, window_start)
);
create index if not exists rate_limits_window_idx on rate_limits (window_start);
