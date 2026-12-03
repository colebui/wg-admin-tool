-- World Guide Admin: initial schema.
-- Conventions: uuid primary keys for console-owned rows, text ids for rows that mirror
-- World Guide (Firebase uids, Firestore doc ids). All timestamps are timestamptz (UTC).

create type admin_role as enum ('viewer', 'editor', 'owner');

-- People who can sign in to the console. Normally created by SCIM from Entra ID.
create table admins (
  id             uuid primary key default gen_random_uuid(),
  external_id    text unique,                -- SCIM externalId (recommend Entra objectId)
  oidc_subject   text unique,                -- "<tid>:<oid>" from the Entra ID token, set on first sign-in
  user_name      text not null,              -- SCIM userName (Entra userPrincipalName)
  display_name   text,
  given_name     text,
  family_name    text,
  email          text,
  title          text,
  active         boolean not null default true,
  role           admin_role,                 -- role assigned directly in the console (optional)
  source         text not null default 'scim' check (source in ('scim', 'bootstrap', 'jit', 'demo')),
  last_login_at  timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create unique index admins_user_name_key on admins (lower(user_name));

-- Entra security groups pushed by SCIM. A group can be mapped to a console role.
create table admin_groups (
  id            uuid primary key default gen_random_uuid(),
  external_id   text unique,
  display_name  text not null,
  role          admin_role,                  -- null = group exists but grants nothing
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index admin_groups_display_name_key on admin_groups (lower(display_name));

create table admin_group_members (
  group_id  uuid not null references admin_groups (id) on delete cascade,
  admin_id  uuid not null references admins (id) on delete cascade,
  primary key (group_id, admin_id)
);
create index admin_group_members_admin_idx on admin_group_members (admin_id);

-- Server-side sessions. The cookie holds a random token; only its SHA-256 is stored.
create table sessions (
  id_hash       text primary key,
  admin_id      uuid not null references admins (id) on delete cascade,
  privacy_mode  boolean not null default true,
  ip            text,
  user_agent    text,
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  expires_at    timestamptz not null
);
create index sessions_admin_idx on sessions (admin_id);

-- Bearer tokens for machine clients (Entra's SCIM provisioning service).
create table api_tokens (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('scim')),
  name          text not null,
  token_hash    text not null unique,
  prefix        text not null,               -- first characters, safe to display
  created_by    uuid references admins (id) on delete set null,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

-- World Guide app users, mirrored from the backend's adminApi /users.
-- Contract: colebui/world-tour-guide docs/usage-and-audit.md
create table app_users (
  uid                 text primary key,
  email               text,
  display_name        text,
  providers           text[] not null default '{}',
  is_anonymous        boolean not null default true,
  auth_deleted        boolean not null default false,
  plan                text not null default 'free' check (plan in ('free', 'subscriber')),
  used_days           text[] not null default '{}',  -- free-trial days used (YYYY-MM-DD), 5 allowed
  last_sign_in_at     timestamptz,
  monthly_budget_usd  numeric(10, 2),        -- console-only: alert threshold set by editors
  created_at          timestamptz,
  synced_at           timestamptz not null default now()
);

-- One row per paid API call made by the World Guide backend (adminApi /usage).
create table usage_events (
  id                   text primary key,     -- idempotency key from the backend
  uid                  text not null,
  occurred_at          timestamptz not null,
  provider             text not null check (provider in ('openai', 'elevenlabs', 'google')),
  model                text not null,
  operation            text not null,
  input_tokens         integer not null default 0,
  cached_input_tokens  integer not null default 0,
  output_tokens        integer not null default 0,
  characters           integer not null default 0,
  requests             integer not null default 0,
  cost_usd             numeric(14, 6) not null default 0,
  place_id             text,
  request_id           text,
  tier                 text,
  price_version        text,
  anonymized_at        timestamptz,            -- set when the user deleted their account (uid = 'deleted')
  synced_at            timestamptz not null default now()
);
create index usage_events_time_idx on usage_events (occurred_at);
create index usage_events_uid_time_idx on usage_events (uid, occurred_at);

-- World Guide's own audit trail (adminApi /audit): account deletes, trial resets, etc.
create table app_audit_events (
  id           text primary key,
  occurred_at  timestamptz not null,
  action       text not null,
  actor_type   text,
  actor_id     text,
  actor_email  text,
  target_uid   text,
  source       text,
  details      jsonb not null default '{}',
  synced_at    timestamptz not null default now()
);
create index app_audit_events_target_idx on app_audit_events (target_uid, occurred_at);

-- Cursor bookkeeping for the pull sync.
create table sync_state (
  stream        text primary key check (stream in ('users', 'usage', 'audit')),
  cursor        text,
  last_run_at   timestamptz,
  last_ok_at    timestamptz,
  last_error    text,
  rows_total    bigint not null default 0
);

-- The console's own audit log. Append-only and hash-chained:
-- hash = sha256(prev_hash || canonical row), so editing or deleting a row breaks the chain.
create table audit_log (
  id           bigserial primary key,
  occurred_at  timestamptz not null default now(),
  actor_type   text not null check (actor_type in ('admin', 'scim', 'system')),
  actor_id     text,
  actor_name   text,
  action       text not null,
  target_type  text,
  target_id    text,
  target_name  text,
  outcome      text not null default 'success' check (outcome in ('success', 'denied', 'failure')),
  ip           text,
  user_agent   text,
  details      jsonb not null default '{}',
  prev_hash    text,
  hash         text not null
);
create index audit_log_time_idx on audit_log (occurred_at desc);
create index audit_log_action_idx on audit_log (action);
create index audit_log_actor_idx on audit_log (actor_id);

create function audit_log_is_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only';
end $$;
create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function audit_log_is_append_only();
-- TRUNCATE bypasses row triggers, so block it too.
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute function audit_log_is_append_only();
