-- Remote capture: the owner asks a paired TV for a one-off screenshot and app snapshot from the web dashboard.
-- The TV opts in (devices.capture_enabled), polls for requests, and uploads the result. Captures are visible to the
-- owner only and last 24 hours. Images live in the private Storage bucket "captures"; this file holds the rows.

alter table public.devices add column if not exists capture_enabled boolean not null default false;
-- Column grants on devices do not include the new column: only the service role sets it, on the TV's word.

-- One request per press of Capture now. At most one is open (pending or claimed) per device.
create table if not exists public.capture_requests (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending', 'claimed', 'done', 'refused', 'expired', 'cancelled')),
  refused_reason text check (refused_reason is null or char_length(refused_reason) <= 40),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  claimed_at timestamptz
);

create unique index if not exists capture_requests_open_idx
  on public.capture_requests (device_id) where status in ('pending', 'claimed');
create index if not exists capture_requests_user_idx on public.capture_requests (user_id, created_at desc);

create table if not exists public.captures (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  request_id uuid references public.capture_requests (id) on delete set null,
  -- The server's clock orders and expires captures; captured_at is the TV's and is shown only when plausible.
  taken_at timestamptz not null default now(),
  captured_at timestamptz not null,
  snapshot jsonb not null,
  -- Path inside the "captures" bucket; null when the image was withheld.
  image_path text check (image_path is null or char_length(image_path) <= 200),
  withheld text check (withheld is null or withheld in (
    'protected_content', 'not_captured_here', 'screen_off', 'android_version', 'excluded_app', 'no_capability'
  )),
  check ((image_path is null) = (withheld is not null))
);

create index if not exists captures_device_time_idx on public.captures (device_id, taken_at desc);
create index if not exists captures_user_time_idx on public.captures (user_id, taken_at desc);

-- Objects of deleted captures wait here until the app removes them through the Storage API; deleting rows of
-- storage.objects directly would leave the files behind.
create table if not exists public.capture_object_trash (
  image_path text primary key,
  created_at timestamptz not null default now()
);

alter table public.capture_requests enable row level security;
alter table public.captures enable row level security;
alter table public.capture_object_trash enable row level security;

-- The owner reads their requests and their captures from the last 24 hours, and deletes captures.
-- Everything else goes through the functions below with the service role.
drop policy if exists "capture_requests_select_own" on public.capture_requests;
create policy "capture_requests_select_own" on public.capture_requests
for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists "captures_select_own" on public.captures;
create policy "captures_select_own" on public.captures
for select to authenticated
using (user_id = (select auth.uid()) and taken_at > now() - interval '24 hours');

drop policy if exists "captures_delete_own" on public.captures;
create policy "captures_delete_own" on public.captures
for delete to authenticated using (user_id = (select auth.uid()));

revoke insert, update on public.capture_requests from anon, authenticated;
revoke insert, update on public.captures from anon, authenticated;
revoke all on public.capture_requests, public.captures, public.capture_object_trash from anon;
revoke all on public.capture_object_trash from authenticated;

-- Every way a capture row goes away (owner delete, newest-20 trim, 24 hour retention, device removal) queues its object.
create or replace function public.captures_queue_object()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.image_path is not null then
    insert into public.capture_object_trash (image_path) values (old.image_path) on conflict do nothing;
  end if;
  return old;
end;
$$;

create or replace trigger captures_queue_object
after delete on public.captures
for each row execute function public.captures_queue_object();

-- Keeps the newest 20 captures of the device.
create or replace function public.captures_trim()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.captures c
  where c.device_id = new.device_id
    and c.id not in (
      select k.id from public.captures k where k.device_id = new.device_id order by k.taken_at desc, k.id limit 20
    );
  return null;
end;
$$;

create or replace trigger captures_trim
after insert on public.captures
for each row execute function public.captures_trim();

-- Revoking a device removes its captures and switches capture off, like deleting it would.
create or replace function public.devices_drop_captures()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.captures where device_id = new.id;
  update public.capture_requests set status = 'cancelled'
  where device_id = new.id and status in ('pending', 'claimed');
  return null;
end;
$$;

create or replace trigger devices_drop_captures
after update of revoked_at on public.devices
for each row when (old.revoked_at is null and new.revoked_at is not null)
execute function public.devices_drop_captures();

-- Security events: the TV writes capture_enabled and capture_disabled; the server writes the other three.
alter table public.security_events add column if not exists detail text check (detail is null or char_length(detail) <= 40);
alter table public.security_events drop constraint if exists security_events_type_check;
alter table public.security_events add constraint security_events_type_check check (
  type in (
    'app_opened', 'lock_shown', 'pin_wrong', 'pin_wait_started', 'unlocked',
    'forgot_pin_opened', 'pin_reset_confirmed', 'pin_enabled', 'pin_changed', 'pin_disabled',
    'capture_enabled', 'capture_disabled', 'capture_requested', 'capture_done', 'capture_refused'
  )
);

create or replace function public.record_capture_event(p_device_id uuid, p_user_id uuid, p_type text, p_detail text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.security_events (device_id, user_id, event_id, type, occurred_at, detail)
  values (p_device_id, p_user_id, gen_random_uuid(), p_type, now(), p_detail);
$$;

-- Marks open requests past their time as expired, once, and logs each as refused. All devices, or one.
create or replace function public.expire_capture_requests(p_device_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_count integer := 0;
begin
  for v_row in
    update public.capture_requests r
    set status = 'expired'
    where r.status in ('pending', 'claimed')
      and r.expires_at <= now()
      and (p_device_id is null or r.device_id = p_device_id)
    returning r.device_id, r.user_id
  loop
    perform public.record_capture_event(v_row.device_id, v_row.user_id, 'capture_refused', 'expired');
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- The TV owner turned Remote capture on or off. Turning it off cancels what is waiting.
create or replace function public.set_capture_enabled(p_device_id uuid, p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.devices set capture_enabled = p_enabled where id = p_device_id and revoked_at is null;
  if not found then
    return false;
  end if;
  if not p_enabled then
    update public.capture_requests set status = 'cancelled'
    where device_id = p_device_id and status in ('pending', 'claimed');
  end if;
  return true;
end;
$$;

-- Opens a request for the owner, or returns the open one. Result: {"status": "ok"|"disabled"|"not_found", "id": ...}.
create or replace function public.open_capture_request(p_device_id uuid, p_user_id uuid, p_ttl_seconds integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_id uuid;
begin
  select d.capture_enabled into v_enabled
  from public.devices d
  where d.id = p_device_id and d.user_id = p_user_id and d.revoked_at is null;
  if v_enabled is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  if not v_enabled then
    perform public.record_capture_event(p_device_id, p_user_id, 'capture_refused', 'disabled');
    return jsonb_build_object('status', 'disabled');
  end if;

  perform public.expire_capture_requests(p_device_id);
  select r.id into v_id from public.capture_requests r
  where r.device_id = p_device_id and r.status in ('pending', 'claimed');
  if v_id is null then
    insert into public.capture_requests (device_id, user_id, expires_at)
    values (p_device_id, p_user_id, now() + make_interval(secs => p_ttl_seconds))
    returning id into v_id;
    perform public.record_capture_event(p_device_id, p_user_id, 'capture_requested', null);
  end if;
  return jsonb_build_object('status', 'ok', 'id', v_id);
end;
$$;

-- The owner's view of one request, after expiring it if its time is up.
create or replace function public.capture_request_status(p_request_id uuid, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.capture_requests;
begin
  select * into v_row from public.capture_requests where id = p_request_id and user_id = p_user_id;
  if not found then
    return null;
  end if;
  if v_row.status in ('pending', 'claimed') and v_row.expires_at <= now() then
    perform public.expire_capture_requests(v_row.device_id);
    select * into v_row from public.capture_requests where id = p_request_id;
  end if;
  return jsonb_build_object(
    'id', v_row.id,
    'status', v_row.status,
    'reason', v_row.refused_reason,
    'captureId', (select c.id from public.captures c where c.request_id = v_row.id)
  );
end;
$$;

-- The TV takes the oldest waiting request of its device, once. Returns no row when there is none.
create or replace function public.claim_capture_request(p_device_id uuid)
returns table (id uuid, expires_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.expire_capture_requests(p_device_id);
  return query
  update public.capture_requests r
  set status = 'claimed', claimed_at = now()
  where r.id = (
    select q.id from public.capture_requests q
    join public.devices d on d.id = q.device_id
    where q.device_id = p_device_id and q.status = 'pending' and q.expires_at > now()
      and d.capture_enabled and d.revoked_at is null
    order by q.created_at
    limit 1
    for update of q skip locked
  )
  returning r.id, r.expires_at;
end;
$$;

-- The TV refuses a request it holds. Returns false when the request is not the device's open one.
create or replace function public.refuse_capture_request(p_request_id uuid, p_device_id uuid, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  update public.capture_requests r
  set status = 'refused', refused_reason = p_reason
  where r.id = p_request_id and r.device_id = p_device_id
    and r.status in ('pending', 'claimed') and r.expires_at > now()
  returning r.user_id into v_user;
  if v_user is null then
    return false;
  end if;
  perform public.record_capture_event(p_device_id, v_user, 'capture_refused', p_reason);
  return true;
end;
$$;

-- True while the device holds this request and it is still within its time: the upload may go ahead.
create or replace function public.capture_request_open(p_request_id uuid, p_device_id uuid)
returns boolean
language sql
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.capture_requests r
    where r.id = p_request_id and r.device_id = p_device_id and r.status = 'claimed' and r.expires_at > now()
  );
$$;

-- Stores the capture of a claimed request and closes the request. False when the request is no longer open.
create or replace function public.store_capture(
  p_capture_id uuid,
  p_request_id uuid,
  p_device_id uuid,
  p_captured_at timestamptz,
  p_snapshot jsonb,
  p_image_path text,
  p_withheld text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
begin
  update public.capture_requests r
  set status = 'done'
  where r.id = p_request_id and r.device_id = p_device_id and r.status = 'claimed' and r.expires_at > now()
  returning r.user_id into v_user;
  if v_user is null then
    return false;
  end if;
  insert into public.captures (id, device_id, user_id, request_id, captured_at, snapshot, image_path, withheld)
  values (p_capture_id, p_device_id, v_user, p_request_id, p_captured_at, p_snapshot, p_image_path, p_withheld);
  perform public.record_capture_event(p_device_id, v_user, 'capture_done', p_withheld);
  return true;
end;
$$;

-- Adds captures to the daily job: they last 24 hours. Requests that never finished are closed and old ones dropped.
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

  delete from public.devices where last_seen_at is null and created_at < now() - interval '1 day';

  select public.expire_capture_requests();
  delete from public.captures where taken_at < now() - interval '24 hours';
  delete from public.capture_requests where created_at < now() - interval '2 days' and status <> 'pending' and status <> 'claimed';

  delete from public.pairing_codes where expires_at < now() - interval '1 day';
  delete from public.rate_limits where window_start < now() - interval '1 day';
  delete from public.share_links where expires_at < now();
$$;

revoke all on function public.captures_queue_object() from public, anon, authenticated;
revoke all on function public.captures_trim() from public, anon, authenticated;
revoke all on function public.devices_drop_captures() from public, anon, authenticated;
revoke all on function public.record_capture_event(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.expire_capture_requests(uuid) from public, anon, authenticated;
revoke all on function public.set_capture_enabled(uuid, boolean) from public, anon, authenticated;
revoke all on function public.open_capture_request(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function public.capture_request_status(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_capture_request(uuid) from public, anon, authenticated;
revoke all on function public.refuse_capture_request(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.capture_request_open(uuid, uuid) from public, anon, authenticated;
revoke all on function public.store_capture(uuid, uuid, uuid, timestamptz, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.expire_capture_requests(uuid) to service_role;
grant execute on function public.set_capture_enabled(uuid, boolean) to service_role;
grant execute on function public.open_capture_request(uuid, uuid, integer) to service_role;
grant execute on function public.capture_request_status(uuid, uuid) to service_role;
grant execute on function public.claim_capture_request(uuid) to service_role;
grant execute on function public.refuse_capture_request(uuid, uuid, text) to service_role;
grant execute on function public.capture_request_open(uuid, uuid) to service_role;
grant execute on function public.store_capture(uuid, uuid, uuid, timestamptz, jsonb, text, text) to service_role;
grant select, delete on public.capture_object_trash to service_role;

-- The private bucket for images. Objects are written and signed with the service role; the policy lets a
-- signed-in owner read only objects under their own user id, as a second line behind the 60 second signed links.
-- Skipped where there is no Storage schema (the plain Postgres of the database tests, which stubs it separately).
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('captures', 'captures', false, 409600, array['image/jpeg'])
    on conflict (id) do update
      set public = false, file_size_limit = 409600, allowed_mime_types = array['image/jpeg'];

    drop policy if exists "captures_owner_read" on storage.objects;
    create policy "captures_owner_read" on storage.objects
    for select to authenticated
    using (bucket_id = 'captures' and (storage.foldername(name))[1] = (select auth.uid())::text);
  end if;
end $$;
