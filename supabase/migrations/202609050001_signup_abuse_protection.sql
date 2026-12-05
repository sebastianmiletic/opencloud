create table if not exists private.signup_device_accounts (
  install_id uuid not null,
  user_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (install_id, user_id)
);
revoke all on private.signup_device_accounts from public, anon, authenticated;

create or replace function private.before_user_created(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(event->'user'->>'email', '')));
  v_domain text := split_part(v_email, '@', 2);
  v_install_text text := coalesce(
    event->'user'->'user_metadata'->>'opencloud_install_id',
    event->'user'->'raw_user_meta_data'->>'opencloud_install_id',
    ''
  );
  v_install_id uuid;
begin
  if v_domain = 'example.com' then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 403,
      'message', 'This email domain is not allowed.'
    ));
  end if;

  if v_install_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 400,
      'message', 'A valid OpenCloud installation is required.'
    ));
  end if;
  v_install_id := v_install_text::uuid;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_install_id::text, 0));
  if (select count(*) from private.signup_device_accounts where install_id = v_install_id) >= 5 then
    return jsonb_build_object('error', jsonb_build_object(
      'http_code', 429,
      'message', 'This installation has reached the five-account limit.'
    ));
  end if;

  return '{}'::jsonb;
end;
$$;
revoke all on function private.before_user_created(jsonb) from public, anon, authenticated;
grant usage on schema private to supabase_auth_admin;
grant execute on function private.before_user_created(jsonb) to supabase_auth_admin;

create or replace function private.register_signup_device()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_install_text text := coalesce(new.raw_user_meta_data->>'opencloud_install_id', '');
begin
  if v_install_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    insert into private.signup_device_accounts(install_id, user_id)
    values (v_install_text::uuid, new.id)
    on conflict (install_id, user_id) do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.register_signup_device() from public, anon, authenticated;

drop trigger if exists on_auth_user_registered_device on auth.users;
create trigger on_auth_user_registered_device
  after insert on auth.users
  for each row execute procedure private.register_signup_device();

create or replace function private.remove_signup_device()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.signup_device_accounts where user_id = old.id;
  return old;
end;
$$;
revoke all on function private.remove_signup_device() from public, anon, authenticated;

drop trigger if exists on_auth_user_remove_signup_device on auth.users;
create trigger on_auth_user_remove_signup_device
  after delete on auth.users
  for each row execute procedure private.remove_signup_device();
