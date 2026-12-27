-- Combine episodes at the series level. Clients receive no sessions, accounts or counts.
create or replace function public.opencloud_top_ten()
returns table (rank_no integer, media_type text, tmdb_id integer)
language sql stable security definer
set search_path = ''
as $$
  with audience as (
    select s.media_type, s.tmdb_id, s.user_id, sum(s.duration_seconds) as seconds
    from public.watch_sessions as s
    join auth.users u on u.id = s.user_id
    left join private.account_access a on a.user_id = s.user_id
    where public.account_is_active()
      and u.email_confirmed_at is not null and not coalesce(u.is_anonymous, false)
      and coalesce(a.state, 'active') = 'active'
      and s.started_at between now() - interval '30 days' and now()
      and s.tmdb_id > 0 and s.media_type in ('movie', 'tv')
      and s.duration_seconds between 1 and 86400
    group by s.media_type, s.tmdb_id, s.user_id
    having sum(s.duration_seconds) >= 60
  )
  select (row_number() over (order by count(*) desc, sum(seconds) desc, media_type, tmdb_id))::integer,
         media_type, tmdb_id
  from audience
  group by media_type, tmdb_id
  order by 1
  limit 10
$$;

revoke all on function public.opencloud_top_ten() from public, anon;
grant execute on function public.opencloud_top_ten() to authenticated;
notify pgrst, 'reload schema';
