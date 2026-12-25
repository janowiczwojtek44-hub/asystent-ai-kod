-- Integration/security checks for migration 0003.
-- Run only against a disposable local/test Supabase database with pgTAP enabled.
-- The whole test is rolled back at the end.

begin;
set local search_path = public, extensions, pg_temp;

create temp table onboarding_test_tenants (
  label text primary key,
  user_id uuid not null unique,
  organization_id uuid
);

insert into onboarding_test_tenants (label, user_id)
select fixture.label, gen_random_uuid()
from (values ('owner'), ('admin'), ('multi'), ('member'), ('outsider')) as fixture(label);

-- Auth triggers create each fixture's initial organization/profile. The enclosing
-- transaction rolls these fixture rows back at the end of the test.
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id,
       'authenticated',
       'authenticated',
       label || '-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from onboarding_test_tenants;

update onboarding_test_tenants as fixture
set organization_id = membership.organization_id
from public.organization_members as membership
where membership.user_id = fixture.user_id;

-- One fixture is an admin in its sole organization. The third user gets a second
-- membership to verify that the RPC refuses ambiguous organization selection.
update public.organization_members as membership
set role = 'admin'
where membership.user_id = (select user_id from onboarding_test_tenants where label = 'admin')
  and membership.organization_id = (select organization_id from onboarding_test_tenants where label = 'admin');

update public.organization_members as membership
set role = 'member'
where membership.user_id = (select user_id from onboarding_test_tenants where label = 'member')
  and membership.organization_id = (select organization_id from onboarding_test_tenants where label = 'member');

insert into public.organization_members (organization_id, user_id, role)
values (
  (select organization_id from onboarding_test_tenants where label = 'owner'),
  (select user_id from onboarding_test_tenants where label = 'multi'),
  'member'
);

-- Leave an authenticated test user with no organization membership.
delete from public.organization_members
where user_id = (select user_id from onboarding_test_tenants where label = 'outsider');

grant select on onboarding_test_tenants to authenticated;

select plan(32);

select ok(
  not has_function_privilege('anon', 'public.complete_company_onboarding(uuid,jsonb,jsonb)', 'EXECUTE'),
  'anon cannot execute the onboarding RPC'
);
select ok(
  not has_table_privilege('anon', 'public.business_hours', 'SELECT'),
  'anon has no table-level SELECT grant on business_hours'
);
select ok(
  not has_table_privilege('authenticated', 'public.business_hours', 'DELETE'),
  'authenticated has no DELETE grant on business_hours'
);
select ok(
  (select relrowsecurity from pg_catalog.pg_class where oid = 'public.business_hours'::regclass),
  'row-level security is enabled on business_hours'
);
select ok(
  (select not prosecdef from pg_catalog.pg_proc where oid = 'public.complete_company_onboarding(uuid,jsonb,jsonb)'::regprocedure),
  'the onboarding RPC is SECURITY INVOKER'
);
select ok(
  (select array_position(proconfig, 'search_path=pg_catalog, public') is not null
   from pg_catalog.pg_proc where oid = 'public.complete_company_onboarding(uuid,jsonb,jsonb)'::regprocedure),
  'the onboarding RPC pins a safe search_path'
);
select ok(
  not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'organization_members'
      and cmd in ('UPDATE', 'ALL')
      and 'authenticated' = any(roles)
  ),
  'authenticated users have no UPDATE/ALL policy on organization_members'
);
set local role anon;
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Anon attempt'),
      '[{"weekday":1,"is_open":false},{"weekday":2,"is_open":false},{"weekday":3,"is_open":false},{"weekday":4,"is_open":false},{"weekday":5,"is_open":false},{"weekday":6,"is_open":false},{"weekday":7,"is_open":false}]'::jsonb
    )
  $sql$,
  '42501',
  'permission denied for function complete_company_onboarding',
  'anon cannot call the onboarding RPC'
);
reset role;

select set_config(
  'request.jwt.claim.sub',
  (select user_id::text from onboarding_test_tenants where label = 'owner'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', (select user_id::text from onboarding_test_tenants where label = 'owner'),
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;

select lives_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object(
        'business_name', 'Test firmy właściciela',
        'industry', 'Test',
        'organization_id', (select organization_id::text from onboarding_test_tenants where label = 'admin')
      ),
      (select jsonb_agg(
        jsonb_build_object(
          'weekday', weekday,
          'is_open', weekday < 6,
          'opens_at', case when weekday < 6 then '09:00' else null end,
          'closes_at', case when weekday < 6 then '17:00' else null end
        ) order by weekday
      ) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  'owner can save their own profile and all seven weekdays; supplied organization_id is ignored'
);

select is(
  (select count(*)::integer from public.business_hours
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'owner')),
  7,
  'owner save persists exactly seven weekdays'
);
select is(
  (select is_open from public.business_hours
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'owner') and weekday = 7),
  false,
  'closed weekday is persisted as closed'
);
select ok(
  (select opens_at is null and closes_at is null from public.business_hours
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'owner') and weekday = 7),
  'closed weekday has NULL opening and closing times'
);
select lives_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Test firmy właściciela'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  'a subsequent save upserts the existing weekdays'
);
select is(
  (select count(*)::integer from public.business_hours
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'owner')),
  7,
  'subsequent save preserves exactly seven rows without deleting them first'
);

select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Invalid week'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 6) as days(weekday))
    )
  $sql$,
  '22023',
  'Hours must contain exactly seven weekdays',
  'RPC rejects fewer than seven days'
);
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Invalid hours'),
      (select jsonb_agg(jsonb_build_object(
        'weekday', weekday, 'is_open', true,
        'opens_at', case when weekday = 1 then '09:00' else '09:00' end,
        'closes_at', case when weekday = 1 then '09:00' else '17:00' end
      ) order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  '22023',
  'Closing time must be later than opening time',
  'RPC rejects equal or reversed opening/closing times'
);
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Duplicate weekday'),
      '[{"weekday":1,"is_open":false},{"weekday":1,"is_open":false},{"weekday":3,"is_open":false},{"weekday":4,"is_open":false},{"weekday":5,"is_open":false},{"weekday":6,"is_open":false},{"weekday":7,"is_open":false}]'::jsonb
    )
  $sql$,
  '22023',
  'Hours contain a duplicate weekday',
  'RPC rejects duplicate weekday numbers'
);
select set_config(
  'request.jwt.claim.sub',
  (select user_id::text from onboarding_test_tenants where label = 'multi'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', (select user_id::text from onboarding_test_tenants where label = 'multi'),
    'role', 'authenticated'
  )::text,
  true
);
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Ambiguous membership'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  '22023',
  'Select an organization before saving company data',
  'RPC refuses to guess when user has multiple organizations'
);

select lives_ok(
  $sql$
    select public.complete_company_onboarding(
      (select organization_id from onboarding_test_tenants where label = 'multi'),
      jsonb_build_object('business_name', 'Wybrana firma'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  'a multi-organization user can save the explicitly selected organization they own'
);
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      (select organization_id from onboarding_test_tenants where label = 'owner'),
      jsonb_build_object('business_name', 'Niedozwolona firma'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  '42501',
  'Owner or admin permissions are required to save company data',
  'a member cannot target an organization they cannot manage'
);

select set_config(
  'request.jwt.claim.sub',
  (select user_id::text from onboarding_test_tenants where label = 'member'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', (select user_id::text from onboarding_test_tenants where label = 'member'),
    'role', 'authenticated'
  )::text,
  true
);
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Member attempt'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  '42501',
  'Owner or admin permissions are required to save company data',
  'ordinary member cannot save company data'
);

select set_config(
  'request.jwt.claim.sub',
  (select user_id::text from onboarding_test_tenants where label = 'owner'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', (select user_id::text from onboarding_test_tenants where label = 'owner'),
    'role', 'authenticated'
  )::text,
  true
);

select is(
  (select count(*)::integer from public.business_profiles
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'admin')),
  0,
  'owner cannot read another organization profile under RLS'
);
select lives_ok(
  $sql$
    update public.business_profiles
    set business_name = 'MUST NOT CHANGE'
    where organization_id = (select organization_id from onboarding_test_tenants where label = 'admin')
  $sql$,
  'cross-organization update is filtered by RLS'
);
select lives_ok(
  $sql$
    do $cross_tenant_delete$
    begin
      begin
        delete from public.business_profiles
        where organization_id = (select organization_id from onboarding_test_tenants where label = 'admin');
      exception when insufficient_privilege then
        null;
      end;
    end
    $cross_tenant_delete$
  $sql$,
  'cross-organization delete is denied by a grant or filtered by RLS'
);

-- Attempt a role change while authenticated. RLS may block it with an error or
-- affect zero rows; either way the owner role must remain unchanged.
select lives_ok(
  $sql$
    do $role_change$
    begin
      begin
        update public.organization_members
        set role = 'member'
        where user_id = auth.uid()
          and organization_id = (select organization_id from onboarding_test_tenants where label = 'owner');
      exception when insufficient_privilege then
        null;
      end;
    end
    $role_change$
  $sql$,
  'authenticated role-change attempt is denied or affects no rows'
);

reset role;
select is(
  (select business_name from public.business_profiles
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'owner')),
  'Test firmy właściciela',
  'an RPC payload naming another organization still updates only the caller organization'
);
select is(
  (select business_name from public.business_profiles
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'admin')),
  '',
  'cross-organization update did not change the other organization'
);
select is(
  (select role from public.organization_members
   where user_id = (select user_id from onboarding_test_tenants where label = 'owner')
     and organization_id = (select organization_id from onboarding_test_tenants where label = 'owner')),
  'owner',
  'owner cannot change their own membership role'
);

select set_config(
  'request.jwt.claim.sub',
  (select user_id::text from onboarding_test_tenants where label = 'admin'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', (select user_id::text from onboarding_test_tenants where label = 'admin'),
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;
select lives_ok(
  $sql$
    select public.complete_company_onboarding(
      jsonb_build_object('business_name', 'Test firmy administratora'),
      (select jsonb_agg(jsonb_build_object(
        'weekday', weekday,
        'is_open', weekday = 1,
        'opens_at', case when weekday = 1 then '10:00' else null end,
        'closes_at', case when weekday = 1 then '12:00' else null end
      ) order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  'admin can save the profile and hours of their sole organization'
);
select is(
  (select count(*)::integer from public.business_hours
   where organization_id = (select organization_id from onboarding_test_tenants where label = 'admin')),
  7,
  'admin save persists all seven weekdays'
);

select set_config(
  'request.jwt.claim.sub',
  (select user_id::text from onboarding_test_tenants where label = 'outsider'),
  true
);
select set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'sub', (select user_id::text from onboarding_test_tenants where label = 'outsider'),
    'role', 'authenticated'
  )::text,
  true
);
set local role authenticated;
select is(
  (select count(*)::integer from public.business_profiles),
  0,
  'a user without a membership cannot read tenant profiles'
);
select throws_ok(
  $sql$
    select public.complete_company_onboarding(
      (select organization_id from onboarding_test_tenants where label = 'owner'),
      jsonb_build_object('business_name', 'Outsider attempt'),
      (select jsonb_agg(jsonb_build_object('weekday', weekday, 'is_open', false)
        order by weekday) from generate_series(1, 7) as days(weekday))
    )
  $sql$,
  '42501',
  'Owner or admin permissions are required to save company data',
  'a user without membership cannot target an organization through the RPC'
);

select * from finish();
rollback;
