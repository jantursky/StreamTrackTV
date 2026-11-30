-- Long dashboard ranges read a few summed rows instead of every hourly row. Hourly rows stay the source of truth:
-- the JS aggregation in apps/web/src/lib/analytics is the reference, and these sums must equal it.

-- Per device and day totals for one user over an inclusive day span. Invoker rights, so row level security applies
-- to a signed-in session; the service role sees only what the caller names in p_user.
create or replace function public.dashboard_rollup(
  p_user uuid,
  p_from date,
  p_to date,
  p_device_ids uuid[] default null
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'usage', coalesce((
      select jsonb_agg(jsonb_build_object(
        'deviceId', device_id, 'day', day, 'packageName', package_name, 'foregroundMs', ms
      ) order by day, device_id, package_name)
      from (
        select device_id, day, package_name, sum(foreground_ms) as ms
        from public.usage_buckets
        where user_id = p_user and day between p_from and p_to
          and (p_device_ids is null or device_id = any (p_device_ids))
        group by device_id, day, package_name
      ) u
    ), '[]'::jsonb),
    'keys', coalesce((
      select jsonb_agg(jsonb_build_object(
        'deviceId', device_id, 'day', day, 'keyClass', key_class, 'count', n
      ) order by day, device_id, key_class)
      from (
        select device_id, day, key_class, sum(count) as n
        from public.key_buckets
        where user_id = p_user and day between p_from and p_to
          and (p_device_ids is null or device_id = any (p_device_ids))
        group by device_id, day, key_class
      ) k
    ), '[]'::jsonb),
    'screen', coalesce((
      select jsonb_agg(jsonb_build_object(
        'deviceId', device_id, 'day', day, 'screenOnMs', ms
      ) order by day, device_id)
      from (
        select device_id, day, sum(screen_on_ms) as ms
        from public.screen_buckets
        where user_id = p_user and day between p_from and p_to
          and (p_device_ids is null or device_id = any (p_device_ids))
        group by device_id, day
      ) s
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.dashboard_rollup(uuid, date, date, uuid[]) from public, anon;
grant execute on function public.dashboard_rollup(uuid, date, date, uuid[]) to authenticated, service_role;

-- Claims a user's weekly digest before it is built, so two overlapping cron runs cannot both send it. The claim
-- holds only when the digest is on and the last claim is older than p_min_interval. Service role only.
create or replace function public.claim_digest(p_user uuid, p_min_interval interval)
returns boolean
language sql
volatile
set search_path = ''
as $$
  with claimed as (
    update public.settings
    set digest_sent_at = now()
    where user_id = p_user
      and digest_enabled
      and (digest_sent_at is null or digest_sent_at < now() - p_min_interval)
    returning 1
  )
  select exists (select 1 from claimed);
$$;

revoke all on function public.claim_digest(uuid, interval) from public, anon, authenticated;
grant execute on function public.claim_digest(uuid, interval) to service_role;
