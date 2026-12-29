-- System administrator authentication, access updates, audit and tenant checks.
begin;
set local search_path = public, extensions, pg_temp;

create temp table admin_fixture (user_id uuid primary key, organization_id uuid);
insert into admin_fixture values (gen_random_uuid(), null), (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'admin-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from admin_fixture;
update admin_fixture fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
grant select on admin_fixture to authenticated, service_role;
insert into public.system_admins(user_id, note)
select user_id, 'pgTAP fixture' from admin_fixture order by user_id limit 1;

select plan(6);
select ok(
  not has_table_privilege('authenticated', 'public.system_admins', 'SELECT')
    and not has_table_privilege('service_role', 'public.organization_access', 'SELECT')
    and has_function_privilege('service_role', 'public.get_system_admin_overview(uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.get_system_admin_overview(uuid)', 'EXECUTE'),
  'system admin data is accessible only through guarded server RPCs'
);

select set_config('request.jwt.claim.role', 'service_role', true);
set local role service_role;
select ok(public.is_system_admin((select user_id from admin_fixture order by user_id limit 1)), 'provisioned system admin is recognized');
select ok(not public.is_system_admin((select user_id from admin_fixture order by user_id desc limit 1)), 'ordinary user is not a system admin');
select is(
  (select count(*) from public.get_system_admin_overview((select user_id from admin_fixture order by user_id limit 1))
   where organization_id = (select organization_id from admin_fixture order by user_id limit 1)),
  1::bigint,
  'system admin overview returns the organization aggregate'
);
select public.set_organization_access(
  (select user_id from admin_fixture order by user_id limit 1),
  (select organization_id from admin_fixture order by user_id limit 1), false, now() + interval '30 days', 'payment review'
);
select is(
  (select count(*) from public.get_system_admin_audit((select user_id from admin_fixture order by user_id limit 1), 100)
   where action_name = 'organization_access_updated'),
  1::bigint,
  'access changes are written to the immutable audit ledger'
);
reset role;

select set_config('request.jwt.claim.sub', (select user_id::text from admin_fixture order by user_id limit 1), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',(select user_id::text from admin_fixture order by user_id limit 1),'role','authenticated')::text, true);
set local role authenticated;
select is(
  (select allowed from public.check_organization_access((select organization_id from admin_fixture order by user_id limit 1))),
  false,
  'organization owner sees the administratively disabled access state'
);
reset role;
select * from finish();
rollback;
