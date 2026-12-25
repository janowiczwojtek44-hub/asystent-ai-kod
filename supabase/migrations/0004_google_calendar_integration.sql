-- Tenant-scoped Google Calendar connection metadata and an encrypted token vault.
-- Apply only after reviewing this additive migration against the target schema.

-- Fail closed before changing anything if this project's foundation differs
-- from the schema the following DDL requires.
do $preflight$
begin
  if to_regclass('public.organizations') is null
     or to_regclass('public.organization_members') is null then
    raise exception 'Google Calendar migration requires public.organizations and public.organization_members';
  end if;
  if not exists (
    select 1 from pg_attribute
    where attrelid = 'public.organizations'::regclass and attname = 'id'
      and atttypid = 'uuid'::regtype and attnum > 0 and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid = 'public.organization_members'::regclass and attname = 'organization_id'
      and atttypid = 'uuid'::regtype and attnum > 0 and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid = 'public.organization_members'::regclass and attname = 'user_id'
      and atttypid = 'uuid'::regtype and attnum > 0 and not attisdropped
  ) or not exists (
    select 1 from pg_attribute
    where attrelid = 'public.organization_members'::regclass and attname = 'role'
      and attnum > 0 and not attisdropped
  ) then
    raise exception 'Google Calendar migration found incompatible organization columns';
  end if;

  if to_regprocedure('public.store_google_calendar_tokens(uuid,uuid,text,text,timestamptz)') is not null
     or to_regprocedure('public.disconnect_google_calendar(uuid,uuid)') is not null
     or to_regprocedure('public.get_google_calendar_token_bundle(uuid,uuid)') is not null
     or to_regprocedure('public.refresh_google_calendar_tokens(uuid,uuid,text,timestamptz)') is not null
     or to_regprocedure('public.set_google_calendar_connection_status(uuid,uuid,text)') is not null then
    raise exception 'A Google Calendar RPC signature already exists; inspect its definition and migration history before applying 0004';
  end if;

  if to_regclass('public.organization_integrations') is not null and exists (
    select required.column_name
    from (values ('organization_id'), ('provider'), ('provider_account_email'), ('connected_at'), ('token_expires_at'), ('connection_status')) as required(column_name)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = 'organization_integrations'
        and c.column_name = required.column_name
    )
  ) then
    raise exception 'Existing public.organization_integrations is incomplete; inspect it before applying 0004';
  end if;
  if to_regclass('asystent_private.integration_oauth_tokens') is not null and exists (
    select required.column_name
    from (values ('organization_id'), ('provider'), ('encrypted_tokens'), ('updated_at')) as required(column_name)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'asystent_private' and c.table_name = 'integration_oauth_tokens'
        and c.column_name = required.column_name
    )
  ) then
    raise exception 'Existing private token vault is incomplete; inspect it before applying 0004';
  end if;
end
$preflight$;

create schema if not exists asystent_private;

create table if not exists public.organization_integrations (
  organization_id uuid not null references public.organizations(id),
  provider text not null check (provider in ('google_calendar')),
  provider_account_email text not null default '',
  connected_at timestamptz not null default now(),
  token_expires_at timestamptz,
  connection_status text not null default 'connected' check (connection_status in ('connected', 'reauthorization_required', 'error')),
  primary key (organization_id, provider)
);

-- The selected calendar is tenant-scoped metadata, never a credential.
alter table public.organization_integrations
  add column if not exists selected_calendar_id text;

create table if not exists asystent_private.integration_oauth_tokens (
  organization_id uuid not null,
  provider text not null,
  encrypted_tokens text not null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, provider),
  constraint integration_oauth_tokens_metadata_fk
    foreign key (organization_id, provider)
    references public.organization_integrations(organization_id, provider)
);

alter table public.organization_integrations enable row level security;
revoke all on public.organization_integrations from public, anon, authenticated, service_role;
grant select on public.organization_integrations to authenticated;
grant update (selected_calendar_id) on public.organization_integrations to authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'organization_integrations'
      and policyname = 'Owners and admins can read organization integration status'
  ) then
    create policy "Owners and admins can read organization integration status"
      on public.organization_integrations for select to authenticated
      using (exists (
        select 1 from public.organization_members m
        where m.organization_id = organization_integrations.organization_id
          and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
      ));
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'organization_integrations'
      and policyname = 'Owners and admins can select organization calendar'
  ) then
    create policy "Owners and admins can select organization calendar"
      on public.organization_integrations for update to authenticated
      using (exists (
        select 1 from public.organization_members m
        where m.organization_id = organization_integrations.organization_id
          and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
      ))
      with check (exists (
        select 1 from public.organization_members m
        where m.organization_id = organization_integrations.organization_id
          and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
      ));
  end if;
end
$$;

-- Restrictive guards compose with any pre-existing permissive policies. RLS
-- combines permissive policies with OR and restrictive policies with AND.
do $guards$
begin
  if exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'organization_integrations'
      and policyname in ('Google Calendar read authorization guard', 'Google Calendar update authorization guard')
  ) then
    raise exception 'Google Calendar RLS guard policy name already exists; inspect its definition before applying 0004';
  end if;

  create policy "Google Calendar read authorization guard"
    on public.organization_integrations as restrictive for select to authenticated
    using (exists (
      select 1 from public.organization_members m
      where m.organization_id = organization_integrations.organization_id
        and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
    ));

  create policy "Google Calendar update authorization guard"
    on public.organization_integrations as restrictive for update to authenticated
    using (exists (
      select 1 from public.organization_members m
      where m.organization_id = organization_integrations.organization_id
        and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
    ))
    with check (exists (
      select 1 from public.organization_members m
      where m.organization_id = organization_integrations.organization_id
        and m.user_id = (select auth.uid()) and m.role in ('owner', 'admin')
    ));
end
$guards$;

alter table asystent_private.integration_oauth_tokens enable row level security;
revoke all on table asystent_private.integration_oauth_tokens from public, anon, authenticated, service_role;

create function public.store_google_calendar_tokens(
  target_organization_id uuid,
  actor_user_id uuid,
  account_email text,
  encrypted_token_bundle text,
  token_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null or encrypted_token_bundle is null or length(encrypted_token_bundle) > 20000 or length(coalesce(account_email, '')) > 254 then
    raise exception 'Invalid integration data' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;

  insert into public.organization_integrations (organization_id, provider, provider_account_email, connected_at, token_expires_at, connection_status)
  values (target_organization_id, 'google_calendar', coalesce(nullif(trim(account_email), ''), ''), now(), token_expires_at, 'connected')
  on conflict (organization_id, provider) do update set
    provider_account_email = excluded.provider_account_email,
    connected_at = now(),
    token_expires_at = excluded.token_expires_at,
    connection_status = 'connected';

  insert into asystent_private.integration_oauth_tokens (organization_id, provider, encrypted_tokens, updated_at)
  values (target_organization_id, 'google_calendar', encrypted_token_bundle, now())
  on conflict (organization_id, provider) do update set
    encrypted_tokens = excluded.encrypted_tokens,
    updated_at = now();
end;
$$;

create function public.disconnect_google_calendar(target_organization_id uuid, actor_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null then raise exception 'Organization and user are required' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;

  delete from asystent_private.integration_oauth_tokens
  where organization_id = target_organization_id and provider = 'google_calendar';

  delete from public.organization_integrations
  where organization_id = target_organization_id and provider = 'google_calendar';
end;
$$;

create function public.get_google_calendar_token_bundle(target_organization_id uuid, actor_user_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  token_bundle text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null then raise exception 'Organization and user are required' using errcode = '22023'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;

  select t.encrypted_tokens into token_bundle
  from asystent_private.integration_oauth_tokens t
  where t.organization_id = target_organization_id and t.provider = 'google_calendar';
  if token_bundle is null then raise exception 'Google Calendar is not connected' using errcode = 'P0002'; end if;
  return token_bundle;
end;
$$;

create function public.refresh_google_calendar_tokens(
  target_organization_id uuid,
  actor_user_id uuid,
  encrypted_token_bundle text,
  token_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_expiry timestamptz := token_expires_at;
  v_encrypted_tokens text := encrypted_token_bundle;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null or encrypted_token_bundle is null or length(encrypted_token_bundle) > 20000 or token_expires_at is null then
    raise exception 'Invalid refreshed token data' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;

  update public.organization_integrations
  set token_expires_at = v_expiry,
      connection_status = 'connected'
  where organization_id = target_organization_id and provider = 'google_calendar';
  if not found then raise exception 'Google Calendar is not connected' using errcode = 'P0002'; end if;

  update asystent_private.integration_oauth_tokens
  set encrypted_tokens = v_encrypted_tokens, updated_at = now()
  where organization_id = target_organization_id and provider = 'google_calendar';
  if not found then raise exception 'Google Calendar tokens are missing' using errcode = 'P0002'; end if;
end;
$$;

create function public.set_google_calendar_connection_status(
  target_organization_id uuid,
  actor_user_id uuid,
  new_status text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null or new_status is null or new_status not in ('connected', 'reauthorization_required', 'error') then
    raise exception 'Invalid connection status update' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  update public.organization_integrations
  set connection_status = new_status
  where organization_id = target_organization_id and provider = 'google_calendar';
  if not found then raise exception 'Google Calendar is not connected' using errcode = 'P0002'; end if;
end;
$$;

revoke all on function public.store_google_calendar_tokens(uuid, uuid, text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.store_google_calendar_tokens(uuid, uuid, text, text, timestamptz) to service_role;
revoke all on function public.disconnect_google_calendar(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.disconnect_google_calendar(uuid, uuid) to service_role;
revoke all on function public.get_google_calendar_token_bundle(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_google_calendar_token_bundle(uuid, uuid) to service_role;
revoke all on function public.refresh_google_calendar_tokens(uuid, uuid, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function public.refresh_google_calendar_tokens(uuid, uuid, text, timestamptz) to service_role;
revoke all on function public.set_google_calendar_connection_status(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.set_google_calendar_connection_status(uuid, uuid, text) to service_role;

comment on table public.organization_integrations is 'Tenant-scoped integration connection status only; secret tokens are stored in asystent_private.integration_oauth_tokens.';
comment on table asystent_private.integration_oauth_tokens is 'Application-encrypted OAuth credentials. Never expose this schema through the Supabase API.';
