begin;
set local search_path=public,extensions,pg_temp;
create temp table admin_ops_fixture(user_id uuid primary key,organization_id uuid);
insert into admin_ops_fixture values(gen_random_uuid(),null),(gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','ops-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from admin_ops_fixture;
update admin_ops_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on admin_ops_fixture to authenticated,service_role;
insert into public.system_admins(user_id,note) select user_id,'pgTAP fixture' from admin_ops_fixture order by user_id limit 1;

select plan(9);
select ok(not has_table_privilege('authenticated','public.system_error_logs','SELECT')
  and has_function_privilege('service_role','public.get_system_admin_error_logs(uuid,timestamptz,timestamptz,text,integer)','EXECUTE')
  and not has_function_privilege('authenticated','public.get_system_admin_error_logs(uuid,timestamptz,timestamptz,text,integer)','EXECUTE')
  and has_function_privilege('authenticated','public.maintenance_access_state()','EXECUTE'),
  'error records are private and maintenance state is available without exposing admin data');

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select public.set_system_feature_flag((select user_id from admin_ops_fixture order by user_id limit 1),'maintenance_mode',true);
select ok(public.record_application_error((select organization_id from admin_ops_fixture order by user_id limit 1),'error','ai','provider_timeout','/api/content/generate') is not null,'service logger records only approved structured error fields');
select throws_ok($$select public.record_application_error(null,'error','ai','bad_code','/api/content/generate?token=unsafe')$$,'22023','Invalid sanitized error record','error route rejects query strings that could carry credentials');
select is((select count(*) from public.get_system_admin_error_logs((select user_id from admin_ops_fixture order by user_id limit 1),now()-interval '1 hour',now()+interval '1 hour','ai',100) where error_code='provider_timeout'),1::bigint,'admin sees filtered error log without raw exception content');
reset role;

select set_config('request.jwt.claim.role','anon',true);
select set_config('request.jwt.claims','{"role":"anon"}',true);
set local role anon;
select ok((select maintenance_enabled and not is_system_admin from public.maintenance_access_state()),'anonymous visitor sees maintenance without learning admin identities');
reset role;

select set_config('request.jwt.claim.sub',(select user_id::text from admin_ops_fixture order by user_id desc limit 1),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from admin_ops_fixture order by user_id desc limit 1),'role','authenticated')::text,true);
set local role authenticated;
select ok((select maintenance_enabled and not is_system_admin from public.maintenance_access_state()),'ordinary user is marked for maintenance interstitial');
reset role;

select set_config('request.jwt.claim.sub',(select user_id::text from admin_ops_fixture order by user_id limit 1),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from admin_ops_fixture order by user_id limit 1),'role','authenticated')::text,true);
set local role authenticated;
select ok((select maintenance_enabled and is_system_admin from public.maintenance_access_state()),'system administrator remains allowed during maintenance');
reset role;

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select public.set_system_feature_flag((select user_id from admin_ops_fixture order by user_id limit 1),'maintenance_mode',false);
select is((select maintenance_enabled from public.maintenance_access_state()),false,'maintenance can be switched off without a client-side flag');
reset role;

select ok(not has_function_privilege('authenticated','public.record_application_error(uuid,text,text,text,text)','EXECUTE'),'authenticated users cannot forge application errors');
select * from finish();
rollback;
