-- Add Meta OAuth metadata and managed Page discovery without storing access
-- tokens outside the existing server-only encrypted vault.
do $preflight$
begin
  if to_regclass('public.organization_integrations') is null
    or to_regclass('asystent_private.integration_oauth_tokens') is null
    or to_regclass('public.organization_members') is null then
    raise exception '0015 requires the integration vault from migration 0004';
  end if;
  if exists (select 1 from public.organization_integrations where provider not in ('google_calendar')) then
    raise exception 'Unexpected integration providers exist; reconcile before applying 0015';
  end if;
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.organization_integrations'::regclass
      and conname = 'organization_integrations_provider_check' and contype = 'c'
  ) then
    raise exception 'Expected integration provider constraint is missing; reconcile before applying 0015';
  end if;
end
$preflight$;

alter table public.organization_integrations
  drop constraint organization_integrations_provider_check;
alter table public.organization_integrations
  add constraint organization_integrations_provider_check check (provider in ('google_calendar','meta'));
alter table public.organization_integrations
  add column provider_account_name text not null default '' check (char_length(provider_account_name) <= 200),
  add column selected_meta_page_id text;

create table public.organization_meta_pages (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  page_id text not null check (page_id ~ '^[0-9]{1,40}$'),
  page_name text not null check (char_length(page_name) between 1 and 200),
  page_tasks text[] not null default '{}',
  instagram_account_id text check (instagram_account_id is null or instagram_account_id ~ '^[0-9]{1,40}$'),
  instagram_username text not null default '' check (char_length(instagram_username) <= 100),
  is_available boolean not null default true,
  updated_at timestamptz not null default now(),
  primary key (organization_id, page_id)
);
create index organization_meta_pages_org_available_idx
  on public.organization_meta_pages(organization_id, is_available, page_name);

alter table public.organization_integrations
  add constraint organization_integrations_selected_meta_page_fk
  foreign key (organization_id, selected_meta_page_id)
  references public.organization_meta_pages(organization_id, page_id);

alter table public.organization_meta_pages enable row level security;
alter table public.organization_meta_pages force row level security;
revoke all on public.organization_meta_pages from public, anon, authenticated, service_role;
grant select on public.organization_meta_pages to authenticated;

create policy organization_meta_pages_admin_read on public.organization_meta_pages for select to authenticated
  using (exists (
    select 1 from public.organization_members m
    where m.organization_id = organization_meta_pages.organization_id
      and m.user_id = (select auth.uid()) and m.role in ('owner','admin')
  ));
create policy organization_meta_pages_admin_guard on public.organization_meta_pages as restrictive for select to authenticated
  using (exists (
    select 1 from public.organization_members m
    where m.organization_id = organization_meta_pages.organization_id
      and m.user_id = (select auth.uid()) and m.role in ('owner','admin')
  ));

create function public.store_meta_connection(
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

  update public.organization_meta_pages set is_available = false, updated_at = now()
  where organization_id = target_organization_id;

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

create function public.get_meta_token_bundle(target_organization_id uuid, actor_user_id uuid)
returns text language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare token_bundle text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  select t.encrypted_tokens into token_bundle from asystent_private.integration_oauth_tokens t
  join public.organization_integrations i using (organization_id, provider)
  where t.organization_id = target_organization_id and t.provider = 'meta' and i.connection_status = 'connected';
  if token_bundle is null then raise exception 'Meta connection unavailable' using errcode = 'P0002'; end if;
  return token_bundle;
end
$function$;

create function public.select_meta_page(target_organization_id uuid, actor_user_id uuid, target_page_id text)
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
      and p.is_available and p.page_tasks @> array['CREATE_CONTENT']::text[]
  ) then raise exception 'Page is unavailable or lacks CREATE_CONTENT access' using errcode = '42501'; end if;
  update public.organization_integrations i set selected_meta_page_id = target_page_id
  where i.organization_id = target_organization_id and i.provider = 'meta' and i.connection_status = 'connected';
  if not found then raise exception 'Meta connection unavailable' using errcode = 'P0002'; end if;
end
$function$;

create function public.disconnect_meta(target_organization_id uuid, actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  delete from asystent_private.integration_oauth_tokens where organization_id = target_organization_id and provider = 'meta';
  update public.organization_integrations set connection_status = 'reauthorization_required', selected_meta_page_id = null
  where organization_id = target_organization_id and provider = 'meta';
  update public.organization_meta_pages set is_available = false, updated_at = now()
  where organization_id = target_organization_id;
end
$function$;

revoke all on function public.store_meta_connection(uuid,uuid,text,text,timestamptz,jsonb) from public, anon, authenticated;
revoke all on function public.get_meta_token_bundle(uuid,uuid) from public, anon, authenticated;
revoke all on function public.select_meta_page(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.disconnect_meta(uuid,uuid) from public, anon, authenticated;
grant execute on function public.store_meta_connection(uuid,uuid,text,text,timestamptz,jsonb) to service_role;
grant execute on function public.get_meta_token_bundle(uuid,uuid) to service_role;
grant execute on function public.select_meta_page(uuid,uuid,text) to service_role;
grant execute on function public.disconnect_meta(uuid,uuid) to service_role;

comment on table public.organization_meta_pages is 'Non-secret tenant-scoped Meta Page and linked Instagram professional account metadata.';
comment on function public.get_meta_token_bundle(uuid,uuid) is 'Returns encrypted Meta OAuth material to the server role only after tenant owner/admin validation.';
notify pgrst, 'reload schema';
