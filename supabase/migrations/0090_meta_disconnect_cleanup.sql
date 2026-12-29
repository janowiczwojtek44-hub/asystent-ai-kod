-- Facebook/Instagram: "Rozłącz" usuwa wszystko, nowe połączenie nie pamięta starych stron,
-- publikować można na stronie z zadaniem CREATE_CONTENT albo MANAGE, a odrzucony token (Graph 190)
-- oznacza połączenie jako wymagające ponownego logowania.
--
-- Usuwane przy "Rozłącz" (tylko dla tej jednej firmy, provider = 'meta'):
--   asystent_private.integration_oauth_tokens  – zaszyfrowany token użytkownika i tokeny stron
--   public.organization_integrations           – nazwa konta, wybrana strona, status
--   public.organization_meta_pages             – nazwy stron, zadania, konta Instagram
-- Przy nowym połączeniu usuwane są wcześniejsze wiersze organization_meta_pages tej firmy.
-- Żadna inna tabela nie ma klucza obcego do organization_meta_pages (poza selected_meta_page_id,
-- który jest czyszczony wcześniej). Migracja sama niczego nie usuwa — zmienia tylko funkcje.

create or replace function public.disconnect_meta(target_organization_id uuid, actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  delete from asystent_private.integration_oauth_tokens where organization_id = target_organization_id and provider = 'meta';
  delete from public.organization_integrations where organization_id = target_organization_id and provider = 'meta';
  delete from public.organization_meta_pages where organization_id = target_organization_id;
end
$function$;

create or replace function public.store_meta_connection(
  target_organization_id uuid,
  actor_user_id uuid,
  account_name text,
  encrypted_token_bundle text,
  token_expires_at timestamptz,
  available_pages jsonb
) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare page_row jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null
    or encrypted_token_bundle is null or length(encrypted_token_bundle) > 30000
    or length(coalesce(account_name, '')) not between 1 and 200
    or available_pages is null or jsonb_typeof(available_pages) <> 'array'
    or jsonb_array_length(available_pages) > 500 then
    raise exception 'Invalid Meta integration data' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;

  insert into public.organization_integrations(
    organization_id, provider, provider_account_name, provider_account_email,
    connected_at, token_expires_at, connection_status, selected_meta_page_id
  ) values (
    target_organization_id, 'meta', trim(account_name), '', now(), token_expires_at, 'connected', null
  ) on conflict (organization_id, provider) do update set
    provider_account_name = excluded.provider_account_name,
    connected_at = now(), token_expires_at = excluded.token_expires_at,
    connection_status = 'connected', selected_meta_page_id = null;

  insert into asystent_private.integration_oauth_tokens(organization_id, provider, encrypted_tokens, updated_at)
  values (target_organization_id, 'meta', encrypted_token_bundle, now())
  on conflict (organization_id, provider) do update set
    encrypted_tokens = excluded.encrypted_tokens, updated_at = now();

  -- Nowe połączenie zaczyna od czystej listy: strony z poprzednich połączeń nie są pamiętane.
  delete from public.organization_meta_pages where organization_id = target_organization_id;

  for page_row in select value from jsonb_array_elements(available_pages)
  loop
    if jsonb_typeof(page_row) <> 'object'
      or coalesce(page_row->>'id', '') !~ '^[0-9]{1,40}$'
      or char_length(coalesce(page_row->>'name', '')) not between 1 and 200
      or (page_row ? 'instagramAccountId' and page_row->>'instagramAccountId' is not null
        and page_row->>'instagramAccountId' !~ '^[0-9]{1,40}$') then
      raise exception 'Invalid Meta Page metadata' using errcode = '22023';
    end if;
    insert into public.organization_meta_pages(
      organization_id, page_id, page_name, page_tasks,
      instagram_account_id, instagram_username, is_available, updated_at
    ) values (
      target_organization_id, page_row->>'id', page_row->>'name',
      case when jsonb_typeof(page_row->'tasks') = 'array'
        then array(select jsonb_array_elements_text(page_row->'tasks')) else '{}'::text[] end,
      nullif(page_row->>'instagramAccountId', ''),
      left(coalesce(page_row->>'instagramUsername', ''), 100), true, now()
    ) on conflict (organization_id, page_id) do update set
      page_name = excluded.page_name, page_tasks = excluded.page_tasks,
      instagram_account_id = excluded.instagram_account_id,
      instagram_username = excluded.instagram_username,
      is_available = true, updated_at = now();
  end loop;
end
$function$;

-- Publikowanie wymaga zadania CREATE_CONTENT; MANAGE (pełna kontrola) obejmuje wszystkie zadania strony.
create or replace function public.select_meta_page(target_organization_id uuid, actor_user_id uuid, target_page_id text)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_meta_pages p
    where p.organization_id = target_organization_id and p.page_id = target_page_id
      and p.is_available and p.page_tasks && array['CREATE_CONTENT','MANAGE']::text[]
  ) then raise exception 'Page is unavailable or lacks CREATE_CONTENT access' using errcode = '42501'; end if;
  update public.organization_integrations i set selected_meta_page_id = target_page_id
  where i.organization_id = target_organization_id and i.provider = 'meta' and i.connection_status = 'connected';
  if not found then raise exception 'Meta connection unavailable' using errcode = 'P0002'; end if;
end
$function$;

-- Graph API odrzucił token (kod 190): karta pokazuje "Błąd" i "Połącz ponownie". Token zostaje,
-- dopóki ktoś nie kliknie "Rozłącz" albo nie połączy się ponownie.
create function public.mark_meta_reauthorization_required(target_organization_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  update public.organization_integrations set connection_status = 'reauthorization_required'
  where organization_id = target_organization_id and provider = 'meta' and connection_status = 'connected';
end
$function$;

revoke all on function public.mark_meta_reauthorization_required(uuid) from public, anon, authenticated;
grant execute on function public.mark_meta_reauthorization_required(uuid) to service_role;
