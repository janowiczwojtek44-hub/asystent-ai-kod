-- Serialize application-created events per organization/calendar without
-- storing events or availability: Google Calendar remains the source of truth.

do $preflight$
begin
  if to_regclass('public.organization_integrations') is null
     or to_regclass('public.organization_members') is null
     or to_regnamespace('asystent_private') is null then
    raise exception 'Google Calendar booking lock requires migration 0004 and its private schema';
  end if;
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'organization_integrations'
      and column_name = 'selected_calendar_id' and data_type = 'text'
  ) then
    raise exception 'Google Calendar booking lock requires selected_calendar_id from migration 0004';
  end if;
  if to_regclass('asystent_private.google_calendar_booking_locks') is not null
     or to_regprocedure('public.acquire_google_calendar_booking_lock(uuid,uuid,text,uuid)') is not null
     or to_regprocedure('public.release_google_calendar_booking_lock(uuid,uuid,text,uuid)') is not null then
    raise exception 'A Google Calendar booking lock object already exists; inspect it before applying 0005';
  end if;
end
$preflight$;

create table asystent_private.google_calendar_booking_locks (
  organization_id uuid not null,
  provider text not null default 'google_calendar' check (provider = 'google_calendar'),
  calendar_id text not null check (char_length(calendar_id) between 1 and 512),
  lock_token uuid not null,
  expires_at timestamptz not null,
  updated_at timestamptz not null default now(),
  primary key (organization_id, calendar_id),
  constraint google_calendar_booking_lock_integration_fk
    foreign key (organization_id, provider)
    references public.organization_integrations(organization_id, provider)
    on delete cascade
);

alter table asystent_private.google_calendar_booking_locks enable row level security;
revoke all on table asystent_private.google_calendar_booking_locks from public, anon, authenticated, service_role;

create function public.acquire_google_calendar_booking_lock(
  target_organization_id uuid,
  actor_user_id uuid,
  target_calendar_id text,
  target_lock_token uuid
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  acquired boolean := false;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Server role required' using errcode = '42501';
  end if;
  if target_organization_id is null or actor_user_id is null or target_lock_token is null
     or target_calendar_id is null or char_length(target_calendar_id) not between 1 and 512 then
    raise exception 'Invalid Google Calendar lock request' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organization_integrations i
    where i.organization_id = target_organization_id
      and i.provider = 'google_calendar'
      and i.selected_calendar_id = target_calendar_id
  ) then
    raise exception 'Selected Google Calendar was not found' using errcode = 'P0002';
  end if;

  insert into asystent_private.google_calendar_booking_locks
    (organization_id, calendar_id, lock_token, expires_at, updated_at)
  values (target_organization_id, target_calendar_id, target_lock_token, now() + interval '90 seconds', now())
  on conflict (organization_id, calendar_id) do update
    set lock_token = excluded.lock_token,
        expires_at = excluded.expires_at,
        updated_at = now()
    where asystent_private.google_calendar_booking_locks.expires_at <= now()
  returning true into acquired;

  return coalesce(acquired, false);
end;
$$;

create function public.release_google_calendar_booking_lock(
  target_organization_id uuid,
  actor_user_id uuid,
  target_calendar_id text,
  target_lock_token uuid
)
returns void
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Server role required' using errcode = '42501';
  end if;
  if target_organization_id is null or actor_user_id is null or target_lock_token is null
     or target_calendar_id is null or char_length(target_calendar_id) not between 1 and 512 then
    raise exception 'Invalid Google Calendar lock release' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id
      and m.user_id = actor_user_id and m.role in ('owner', 'admin')
  ) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;

  delete from asystent_private.google_calendar_booking_locks
  where organization_id = target_organization_id
    and calendar_id = target_calendar_id
    and lock_token = target_lock_token;
end;
$$;

revoke all on function public.acquire_google_calendar_booking_lock(uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.acquire_google_calendar_booking_lock(uuid, uuid, text, uuid) to service_role;
revoke all on function public.release_google_calendar_booking_lock(uuid, uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.release_google_calendar_booking_lock(uuid, uuid, text, uuid) to service_role;

comment on table asystent_private.google_calendar_booking_locks is 'Short-lived application mutexes for serializing Google Calendar event creation; Google Calendar remains the event source of truth.';
notify pgrst, 'reload schema';
