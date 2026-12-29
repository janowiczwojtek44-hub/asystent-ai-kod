-- Narrow public API grants and remove unnecessary SECURITY DEFINER RPC access.

do $preflight$
begin
  if to_regclass('public.organizations') is null
     or to_regclass('public.organization_members') is null
     or to_regclass('public.business_profiles') is null
     or to_regclass('public.profiles') is null
     or to_regclass('public.business_hours') is null
     or to_regnamespace('asystent_private') is null
     or to_regprocedure('public.is_org_member(uuid)') is null
     or to_regprocedure('asystent_private.is_org_member(uuid)') is not null
     or to_regprocedure('public.create_initial_organization()') is null
     or to_regprocedure('public.handle_new_user()') is null
     or to_regprocedure('public.complete_company_onboarding(uuid,jsonb,jsonb)') is null then
    raise exception 'Access hardening requires migrations 0001-0003 and the organization-aware onboarding RPC';
  end if;

  if exists (
    select required.column_name
    from (values
      ('business_name'), ('industry'), ('description'), ('offerings'), ('prices'),
      ('opening_hours'), ('address'), ('contact_details'), ('booking_info'),
      ('faqs'), ('customer_service_rules'), ('communication_style'),
      ('website_url'), ('social_links'), ('updated_at'), ('phone'),
      ('business_email'), ('additional_info'), ('onboarding_completed_at')
    ) as required(column_name)
    where not exists (
      select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = 'business_profiles'
        and c.column_name = required.column_name
    )
  ) then
    raise exception 'Access hardening found an incomplete business_profiles schema';
  end if;

  if not exists (
       select 1 from pg_policies where schemaname = 'public'
         and tablename = 'business_hours' and policyname = 'Owners and admins can insert business hours'
     ) or not exists (
       select 1 from pg_policies where schemaname = 'public'
         and tablename = 'business_hours' and policyname = 'Owners and admins can update business hours'
     ) then
    raise exception 'Access hardening requires the owner/admin business_hours policies from migration 0003';
  end if;
end
$preflight$;

-- Keep RLS in place while removing API roles' unused table-level powers.
revoke all on table public.organizations, public.organization_members,
  public.business_profiles, public.profiles, public.business_hours
  from public, anon, authenticated;

grant select on table public.organizations to authenticated;
grant update (name) on table public.organizations to authenticated;
grant select on table public.organization_members to authenticated;
grant select on table public.business_profiles to authenticated;
grant update (
  business_name, industry, description, offerings, prices, opening_hours,
  address, contact_details, booking_info, faqs, customer_service_rules,
  communication_style, website_url, social_links, updated_at,
  phone, business_email, additional_info, onboarding_completed_at
) on table public.business_profiles to authenticated;
grant select on table public.profiles to authenticated;
grant update (display_name) on table public.profiles to authenticated;
grant select, insert, update on table public.business_hours to authenticated;

-- The older ALL policies allowed profile deletion. Profile creation is handled
-- by the trusted auth trigger; normal users only need owner/admin updates.
drop policy if exists "Owners and admins can edit business profile" on public.business_profiles;
create policy "Owners and admins can update business profile"
  on public.business_profiles for update to authenticated
  using (exists (
    select 1 from public.organization_members m
    where m.organization_id = business_profiles.organization_id
      and m.user_id = (select auth.uid())
      and m.role in ('owner', 'admin')
  ))
  with check (exists (
    select 1 from public.organization_members m
    where m.organization_id = business_profiles.organization_id
      and m.user_id = (select auth.uid())
      and m.role in ('owner', 'admin')
  ));

-- 0002 creates an ALL policy; 0003 replaces it with separate insert/update
-- policies, so remove the stale policy and keep DELETE unavailable.
drop policy if exists "Owners and admins can edit business hours" on public.business_hours;

-- These routines are trigger-only or RLS helpers, not anonymous RPC endpoints.
revoke all on function public.create_initial_organization() from public, anon, authenticated, service_role;
revoke all on function public.handle_new_user() from public, anon, authenticated, service_role;
-- Keep the RLS helper callable by authenticated policy evaluation while moving
-- it outside PostgREST's public RPC schema. The private schema must remain
-- absent from the project's exposed API schemas.
revoke all on schema asystent_private from public, anon, authenticated, service_role;
grant usage on schema asystent_private to authenticated;
alter function public.is_org_member(uuid) set schema asystent_private;
revoke all on function asystent_private.is_org_member(uuid) from public, anon, authenticated, service_role;
grant execute on function asystent_private.is_org_member(uuid) to authenticated;

revoke all on function public.complete_company_onboarding(uuid, jsonb, jsonb) from public, anon, service_role;
grant execute on function public.complete_company_onboarding(uuid, jsonb, jsonb) to authenticated;
revoke all on function public.complete_company_onboarding(jsonb, jsonb) from public, anon, service_role;
grant execute on function public.complete_company_onboarding(jsonb, jsonb) to authenticated;

-- Preserve row-level protection on every tenant table.
alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.business_profiles enable row level security;
alter table public.profiles enable row level security;
alter table public.business_hours enable row level security;
