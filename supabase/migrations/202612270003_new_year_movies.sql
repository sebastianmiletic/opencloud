-- Same audience rule as Top 10, restricted to movies during the current
-- New Year shelf. Use a single UTC window for the shared sitewide ranking.
create or replace function public.opencloud_new_year_movies()
returns table (tmdb_id integer)
language sql stable security definer
set search_path = ''
as $$
  with season as (
    select date_trunc('year', (now() at time zone 'UTC') + interval '6 days') at time zone 'UTC' as midnight
  ), audience as (
    select s.tmdb_id, s.user_id, sum(s.duration_seconds) as seconds
    from public.watch_sessions s
    join auth.users u on u.id = s.user_id
    left join private.account_access a on a.user_id = s.user_id
    cross join season
    where public.account_is_active()
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false)
      and coalesce(a.state, 'active') = 'active'
      and s.started_at >= season.midnight - interval '120 hours'
      and s.started_at < season.midnight + interval '48 hours'
      and s.started_at <= now()
      and s.tmdb_id > 0 and s.media_type = 'movie'
      and s.duration_seconds between 1 and 86400
    group by s.tmdb_id, s.user_id
    having sum(s.duration_seconds) >= 60
  )
  select audience.tmdb_id
  from audience
  group by audience.tmdb_id
  order by count(*) desc, sum(seconds) desc, audience.tmdb_id
  limit 10
$$;
revoke all on function public.opencloud_new_year_movies() from public, anon;
grant execute on function public.opencloud_new_year_movies() to authenticated;
notify pgrst, 'reload schema';
