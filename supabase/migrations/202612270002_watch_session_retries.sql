-- Older app versions omit this key. Keep those rows intact and allow
-- concurrent retries of a measured session to converge on a single row.
alter table public.watch_sessions add column if not exists client_session text
  check (length(client_session) between 1 and 120);
create unique index if not exists watch_sessions_client_session_idx
  on public.watch_sessions (user_id, client_session);
notify pgrst, 'reload schema';
