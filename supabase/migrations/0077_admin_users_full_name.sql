-- Panel administratora: lista użytkowników pokazuje imię i nazwisko podane przy rejestracji
-- (auth.users.raw_user_meta_data: first_name, last_name, full_name) i pozwala szukać także po nich.
-- Funkcja zmienia typ zwracany, więc trzeba ją utworzyć od nowa. Nie dotyka żadnych danych.
-- Dostęp bez zmian: tylko service_role i tylko dla aktora z tabeli system_admins.

drop function if exists public.get_system_admin_users(uuid, text, integer, integer);

create function public.get_system_admin_users(actor_user_id uuid, search_term text default '', row_limit integer default 100, row_offset integer default 0)
returns table(user_id uuid, email text, full_name text, created_at timestamptz, last_sign_in_at timestamptz, is_blocked boolean, organizations jsonb)
language plpgsql
stable
security definer
set search_path to 'pg_catalog', 'public', 'auth'
as $function$
declare
  pattern text := '%' || replace(replace(replace(coalesce(search_term, ''), '\', '\\'), '%', '\%'), '_', '\_') || '%';
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id = actor_user_id) then
    raise exception 'System administrator required' using errcode = '42501';
  end if;
  if row_limit not between 1 and 200 or row_offset < 0 or length(coalesce(search_term, '')) > 200 then
    raise exception 'Invalid page parameters' using errcode = '22023';
  end if;
  return query
  select u.id,
    u.email::text,
    nullif(left(btrim(coalesce(nullif(btrim(u.raw_user_meta_data->>'full_name'), ''),
      concat_ws(' ', nullif(btrim(u.raw_user_meta_data->>'first_name'), ''), nullif(btrim(u.raw_user_meta_data->>'last_name'), '')))), 160), ''),
    u.created_at,
    u.last_sign_in_at,
    coalesce(u.banned_until > now(), false),
    coalesce((select jsonb_agg(jsonb_build_object('organizationId', o.id, 'name', o.name, 'role', m.role) order by o.name)
      from public.organization_members m join public.organizations o on o.id = m.organization_id where m.user_id = u.id), '[]'::jsonb)
  from auth.users u
  where coalesce(search_term, '') = ''
    or u.email ilike pattern
    or coalesce(u.raw_user_meta_data->>'full_name', '') ilike pattern
    or concat_ws(' ', u.raw_user_meta_data->>'first_name', u.raw_user_meta_data->>'last_name') ilike pattern
  order by u.created_at desc, u.id
  limit row_limit offset row_offset;
end
$function$;

revoke all on function public.get_system_admin_users(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.get_system_admin_users(uuid, text, integer, integer) to service_role;
