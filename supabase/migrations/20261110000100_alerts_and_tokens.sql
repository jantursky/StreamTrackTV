-- Owner alerts (email and webhook), personal access tokens for the read API, and their audit trail.
-- Every statement is idempotent so the file can be applied again safely.

-- Which alerts the owner wants. Everything is off until they switch it on.
create table if not exists public.alert_settings (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  goal_reached boolean not null default false,
  bedtime_screen_on boolean not null default false,
  wrong_pin boolean not null default false,
  silent_tv boolean not null default false,
  -- Local times in the owner's time zone (settings.timezone). Alerts raised inside quiet hours are held.
  quiet_start time,
  quiet_end time,
  bedtime_start time,
  bedtime_end time,
  email_enabled boolean not null default false,
  -- App names are left out of alerts unless the owner opts in.
  app_names_in_alerts boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.alert_settings enable row level security;

drop policy if exists "alert_settings_all_own" on public.alert_settings;
create policy "alert_settings_all_own" on public.alert_settings
for all to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

-- One row per alert and channel. The unique key is what makes a second evaluation harmless: the job inserts
-- first and sends only when the insert created the row.
create table if not exists public.alert_deliveries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  kind text not null check (kind in ('goal', 'bedtime', 'wrong_pin', 'silent_tv')),
  dedupe_key text not null check (char_length(dedupe_key) between 1 and 200),
  channel text not null check (channel in ('email', 'webhook')),
  status text not null default 'pending' check (status in ('pending', 'held', 'sent', 'failed', 'dropped')),
  attempts integer not null default 0 check (attempts >= 0 and attempts <= 10),
  -- The alert itself, so a held or retried delivery can be sent later: kind, device name, time, value, app.
  payload jsonb not null,
  last_error text check (last_error is null or char_length(last_error) <= 200),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (user_id, device_id, kind, dedupe_key, channel)
);

create index if not exists alert_deliveries_user_time_idx on public.alert_deliveries (user_id, created_at desc);
create index if not exists alert_deliveries_pending_idx on public.alert_deliveries (status, created_at)
  where status in ('held', 'failed');

alter table public.alert_deliveries enable row level security;

drop policy if exists "alert_deliveries_select_own" on public.alert_deliveries;
create policy "alert_deliveries_select_own" on public.alert_deliveries
for select to authenticated using (user_id = (select auth.uid()));

revoke insert, update, delete on public.alert_deliveries from anon, authenticated;
revoke all on public.alert_deliveries from anon;

-- The owner's webhook address. The signing secret is readable by the service role only: the owner can see
-- the address and when it was set, and can write a new secret when rotating, but never read it back.
create table if not exists public.webhook_endpoints (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  url text not null check (char_length(url) between 8 and 2048 and url like 'https://%'),
  secret text not null check (char_length(secret) between 32 and 128),
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);

alter table public.webhook_endpoints enable row level security;

drop policy if exists "webhook_endpoints_select_own" on public.webhook_endpoints;
create policy "webhook_endpoints_select_own" on public.webhook_endpoints
for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "webhook_endpoints_insert_own" on public.webhook_endpoints;
create policy "webhook_endpoints_insert_own" on public.webhook_endpoints
for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "webhook_endpoints_update_own" on public.webhook_endpoints;
create policy "webhook_endpoints_update_own" on public.webhook_endpoints
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

drop policy if exists "webhook_endpoints_delete_own" on public.webhook_endpoints;
create policy "webhook_endpoints_delete_own" on public.webhook_endpoints
for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.webhook_endpoints from anon, authenticated;
grant select (user_id, url, created_at, rotated_at) on public.webhook_endpoints to authenticated;
grant insert (user_id, url, secret) on public.webhook_endpoints to authenticated;
grant update (url, secret, rotated_at) on public.webhook_endpoints to authenticated;
grant delete on public.webhook_endpoints to authenticated;
grant select, insert, update, delete on public.webhook_endpoints to service_role;

-- Personal access tokens for scripts. Only a hash is stored; the value is shown once at creation.
-- The prefix (`stp_` plus the first characters) lets the owner tell tokens apart in the list.
create table if not exists public.api_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  prefix text not null check (char_length(prefix) between 4 and 16),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create index if not exists api_tokens_user_idx on public.api_tokens (user_id);

alter table public.api_tokens enable row level security;

drop policy if exists "api_tokens_select_own" on public.api_tokens;
create policy "api_tokens_select_own" on public.api_tokens
for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "api_tokens_insert_own" on public.api_tokens;
create policy "api_tokens_insert_own" on public.api_tokens
for insert to authenticated with check (user_id = (select auth.uid()));

drop policy if exists "api_tokens_update_own" on public.api_tokens;
create policy "api_tokens_update_own" on public.api_tokens
for update to authenticated
using (user_id = (select auth.uid()))
with check (user_id = (select auth.uid()));

revoke all on public.api_tokens from anon;
revoke insert, update on public.api_tokens from authenticated;
grant insert (user_id, name, token_hash, prefix) on public.api_tokens to authenticated;
-- The hash never leaves the database for a session: the list reads everything but token_hash.
revoke select on public.api_tokens from authenticated;
grant select (id, user_id, name, prefix, created_at, last_used_at, revoked_at) on public.api_tokens to authenticated;
-- Only revoking is a user action; last use is written by the service role.
grant update (revoked_at) on public.api_tokens to authenticated;

-- What happened to each token: created, used after a day of silence, revoked. Written by the service role.
create table if not exists public.api_token_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  token_id uuid not null references public.api_tokens (id) on delete cascade,
  kind text not null check (kind in ('created', 'used', 'revoked')),
  at timestamptz not null default now()
);

create index if not exists api_token_events_user_time_idx on public.api_token_events (user_id, at desc);

alter table public.api_token_events enable row level security;

drop policy if exists "api_token_events_select_own" on public.api_token_events;
create policy "api_token_events_select_own" on public.api_token_events
for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.api_token_events from anon, authenticated;
grant select on public.api_token_events to authenticated;

-- Alert history goes with the retention of the usage it came from, and never stays longer than 90 days.
-- Redefines the daily job from the security events migration with this one extra statement.
create or replace function public.apply_retention()
returns void
language sql
security definer
set search_path = ''
as $$
  delete from public.usage_buckets b using public.settings s
  where b.user_id = s.user_id and b.day < current_date - s.retention_days;

  delete from public.key_buckets b using public.settings s
  where b.user_id = s.user_id and b.day < current_date - s.retention_days;

  delete from public.screen_buckets b using public.settings s
  where b.user_id = s.user_id and b.day < current_date - s.retention_days;

  delete from public.security_events e using public.settings s
  where e.user_id = s.user_id and e.occurred_at < now() - make_interval(days => s.retention_days);

  delete from public.alert_deliveries d
  where d.created_at < now() - interval '90 days';

  delete from public.devices where last_seen_at is null and created_at < now() - interval '1 day';

  delete from public.pairing_codes where expires_at < now() - interval '1 day';
  delete from public.rate_limits where window_start < now() - interval '1 day';
  delete from public.share_links where expires_at < now();
$$;
