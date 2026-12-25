-- System-wide administration is separate from organization roles. No API role
-- can assign itself as a system admin; bootstrap is a reviewed operator action.
do $preflight$
begin
  if to_regclass('public.organizations') is null
    or to_regclass('public.organization_members') is null
    or to_regclass('public.ai_usage') is null
    or to_regclass('public.organization_integrations') is null then
    raise exception '0016 requires migrations 0001, 0004, 0007, and 0015';
  end if;
  if to_regclass('public.system_admins') is not null
    or to_regclass('public.organization_access') is not null
    or to_regclass('public.system_admin_audit') is not null then
    raise exception 'System administration objects already exist; reconcile before applying 0016';
  end if;
end
$preflight$;

create table public.system_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_at timestamptz not null default now(),
  granted_by uuid references auth.users(id) on delete set null,
  note text not null default '' check (char_length(note) <= 500)
);

create table public.organization_access (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  enabled boolean not null default true,
  valid_until timestamptz,
  reason text not null default '' check (char_length(reason) <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id)
);

create table public.system_admin_audit (
  id bigint generated always as identity primary key,
  actor_user_id uuid not null references auth.users(id),
  organization_id uuid references public.organizations(id) on delete set null,
  action text not null check (action in ('organization_access_updated')),
  before_state jsonb not null default '{}'::jsonb,
  after_state jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index system_admin_audit_created_idx on public.system_admin_audit(created_at desc);

alter table public.system_admins enable row level security;
alter table public.system_admins force row level security;
alter table public.organization_access enable row level security;
alter table public.organization_access force row level security;
alter table public.system_admin_audit enable row level security;
alter table public.system_admin_audit force row level security;
revoke all on public.system_admins, public.organization_access, public.system_admin_audit from public, anon, authenticated, service_role;

create function public.is_system_admin(target_user_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public
as $function$
  select auth.role() = 'service_role' and exists (
    select 1 from public.system_admins a where a.user_id = target_user_id
  );
$function$;

create function public.get_system_admin_overview(actor_user_id uuid)
returns table (
  organization_id uuid,
  organization_name text,
  member_count bigint,
  access_enabled boolean,
  access_valid_until timestamptz,
  access_reason text,
  access_updated_at timestamptz,
  ai_events_30d bigint,
  integrations jsonb
)
language plpgsql stable security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.system_admins a where a.user_id = actor_user_id
  ) then raise exception 'System administrator required' using errcode = '42501'; end if;
  return query
  select o.id, o.name, count(distinct m.user_id)::bigint,
    coalesce(access.enabled, true), access.valid_until, coalesce(access.reason, ''), access.updated_at,
    (select count(*)::bigint from public.ai_usage usage
      where usage.organization_id = o.id and usage.created_at >= now() - interval '30 days'),
    coalesce((select jsonb_object_agg(i.provider, jsonb_build_object(
      'status', i.connection_status, 'connectedAt', i.connected_at
    )) from public.organization_integrations i where i.organization_id = o.id), '{}'::jsonb)
  from public.organizations o
  left join public.organization_members m on m.organization_id = o.id
  left join public.organization_access access on access.organization_id = o.id
  group by o.id, o.name, access.enabled, access.valid_until, access.reason, access.updated_at
  order by o.name, o.id;
end
$function$;

create function public.set_organization_access(
  actor_user_id uuid,
  target_organization_id uuid,
  new_enabled boolean,
  new_valid_until timestamptz,
  new_reason text
) returns void
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare old_state jsonb;
declare new_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.system_admins a where a.user_id = actor_user_id
  ) then raise exception 'System administrator required' using errcode = '42501'; end if;
  if target_organization_id is null or new_enabled is null or length(coalesce(new_reason, '')) > 1000 then
    raise exception 'Invalid organization access settings' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organizations o where o.id = target_organization_id) then
    raise exception 'Organization not found' using errcode = 'P0002';
  end if;
  select jsonb_build_object('enabled', coalesce(a.enabled, true), 'validUntil', a.valid_until, 'reason', coalesce(a.reason, ''))
  into old_state from public.organization_access a where a.organization_id = target_organization_id;
  if old_state is null then old_state := jsonb_build_object('enabled', true, 'validUntil', null, 'reason', ''); end if;
  insert into public.organization_access(organization_id, enabled, valid_until, reason, updated_at, updated_by)
  values (target_organization_id, new_enabled, new_valid_until, trim(coalesce(new_reason, '')), now(), actor_user_id)
  on conflict (organization_id) do update set enabled = excluded.enabled,
    valid_until = excluded.valid_until, reason = excluded.reason, updated_at = now(), updated_by = actor_user_id;
  new_state := jsonb_build_object('enabled', new_enabled, 'validUntil', new_valid_until, 'reason', trim(coalesce(new_reason, '')));
  insert into public.system_admin_audit(actor_user_id, organization_id, action, before_state, after_state)
  values (actor_user_id, target_organization_id, 'organization_access_updated', old_state, new_state);
end
$function$;

create function public.check_organization_access(target_organization_id uuid)
returns table (allowed boolean, reason text, valid_until timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null or not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = auth.uid()
  ) then
    return query select false, 'Organization membership required'::text, null::timestamptz;
    return;
  end if;
  return query
  select coalesce(a.enabled, true) and (a.valid_until is null or a.valid_until > now()),
    coalesce(a.reason, ''), a.valid_until
  from (select 1) singleton
  left join public.organization_access a on a.organization_id = target_organization_id;
end
$function$;

revoke all on function public.is_system_admin(uuid) from public, anon, authenticated;
revoke all on function public.get_system_admin_overview(uuid) from public, anon, authenticated;
revoke all on function public.set_organization_access(uuid,uuid,boolean,timestamptz,text) from public, anon, authenticated;
revoke all on function public.check_organization_access(uuid) from public, anon, authenticated, service_role;
grant execute on function public.is_system_admin(uuid) to service_role;
grant execute on function public.get_system_admin_overview(uuid) to service_role;
grant execute on function public.set_organization_access(uuid,uuid,boolean,timestamptz,text) to service_role;
grant execute on function public.check_organization_access(uuid) to authenticated;
comment on table public.system_admins is 'System-wide SaaS administrators; managed only by trusted database operators.';
comment on function public.get_system_admin_overview(uuid) is 'Returns tenant-level aggregates and integration status only to provisioned system admins via service_role.';
comment on function public.check_organization_access(uuid) is 'Returns organization entitlement state; no entitlement row means access allowed.';
notify pgrst, 'reload schema';
