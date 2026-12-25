-- Read-only assertions for migration 0006.
-- Run only against a disposable local/test Supabase database with pgTAP enabled.

begin;

select plan(17);

select ok(
  to_regprocedure('public.is_org_member(uuid)') is null,
  'the RLS helper is no longer exposed in public'
);
select ok(
  to_regprocedure('asystent_private.is_org_member(uuid)') is not null,
  'the private RLS helper exists'
);
select ok(
  not has_function_privilege('anon', 'asystent_private.is_org_member(uuid)', 'EXECUTE'),
  'anon cannot execute the private RLS helper'
);
select ok(
  has_function_privilege('authenticated', 'asystent_private.is_org_member(uuid)', 'EXECUTE'),
  'authenticated can evaluate membership policies'
);
select ok(
  not has_function_privilege('anon', 'public.create_initial_organization()', 'EXECUTE'),
  'anon cannot invoke the organization trigger function'
);
select ok(
  not has_function_privilege('authenticated', 'public.create_initial_organization()', 'EXECUTE'),
  'authenticated cannot invoke the organization trigger function'
);
select ok(
  not has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE'),
  'anon cannot invoke the profile trigger function'
);
select ok(
  not has_table_privilege('anon', 'public.organizations', 'SELECT'),
  'anon has no organization table grant'
);
select ok(
  not has_table_privilege('anon', 'public.business_profiles', 'TRUNCATE'),
  'anon has no TRUNCATE grant on business_profiles'
);
select ok(
  not has_table_privilege('authenticated', 'public.business_profiles', 'DELETE'),
  'authenticated has no DELETE grant on business_profiles'
);
select ok(
  not has_table_privilege('authenticated', 'public.organization_members', 'UPDATE'),
  'authenticated cannot update membership rows'
);
select ok(
  has_column_privilege('authenticated', 'public.organizations', 'name', 'UPDATE')
    and not has_column_privilege('authenticated', 'public.organizations', 'id', 'UPDATE'),
  'authenticated can update only the organization name'
);
select ok(
  has_column_privilege('authenticated', 'public.business_profiles', 'business_name', 'UPDATE')
    and not has_column_privilege('authenticated', 'public.business_profiles', 'organization_id', 'UPDATE'),
  'authenticated can edit profile fields but cannot move a profile to another tenant'
);
select ok(
  (select relrowsecurity from pg_class where oid = 'public.business_profiles'::regclass),
  'business_profiles keeps RLS enabled'
);
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'business_profiles'
      and permissive = 'PERMISSIVE' and cmd in ('DELETE', 'ALL') and 'authenticated' = any(roles)
  ),
  'there is no authenticated DELETE or ALL policy on business_profiles'
);
select ok(
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'business_profiles'
      and cmd = 'UPDATE' and 'authenticated' = any(roles)
  ),
  'owner/admin profile updates remain governed by an UPDATE policy'
);
select ok(
  has_function_privilege('authenticated', 'public.complete_company_onboarding(uuid,jsonb,jsonb)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.complete_company_onboarding(uuid,jsonb,jsonb)', 'EXECUTE'),
  'only authenticated callers can execute the organization-aware onboarding RPC'
);

select * from finish();
rollback;
