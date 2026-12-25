begin;
set local search_path=public,extensions,pg_temp;
create temp table admin_customer_fixture(user_id uuid primary key,organization_id uuid);
insert into admin_customer_fixture values(gen_random_uuid(),null),(gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','customer-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from admin_customer_fixture;
update admin_customer_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on admin_customer_fixture to authenticated,service_role;
insert into public.system_admins(user_id,note) select user_id,'pgTAP fixture' from admin_customer_fixture order by user_id limit 1;

select plan(12);
select ok(not has_table_privilege('authenticated','public.system_feature_flags','SELECT')
  and not has_table_privilege('authenticated','public.user_ai_limits','SELECT')
  and has_function_privilege('service_role','public.get_system_admin_customer(uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.get_system_admin_customer(uuid,uuid)','EXECUTE'),
  'customer and platform controls are available only through guarded server RPCs');

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select public.set_system_feature_flag((select user_id from admin_customer_fixture order by user_id limit 1),'social_publish',true);
select public.set_system_admin_feature_entitlement((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),null,'social_publish',true,now()-interval '1 hour',null,'test');
select public.set_system_admin_feature_entitlement((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),(select user_id from admin_customer_fixture order by user_id limit 1),'social_publish',false,now()-interval '1 hour',now()+interval '1 day','test');
select is((select count(*) from public.get_system_admin_audit((select user_id from admin_customer_fixture order by user_id limit 1),100) where action_name in ('system_feature_updated','organization_feature_updated','user_feature_updated')),3::bigint,'each entitlement change is recorded');
reset role;

select set_config('request.jwt.claim.sub',(select user_id::text from admin_customer_fixture order by user_id limit 1),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from admin_customer_fixture order by user_id limit 1),'role','authenticated')::text,true);
set local role authenticated;
select is(public.system_admin_feature_access((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),(select user_id from admin_customer_fixture order by user_id limit 1),'social_publish'),false,'individual deny overrides an enabled organization entitlement');
select throws_ok(format('select public.system_admin_feature_access(%L::uuid,%L::uuid,%L::uuid,%L)',(select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),(select user_id from admin_customer_fixture order by user_id desc limit 1),'social_publish'),'42501','Active organization membership required','a user cannot inspect another user feature access');
select throws_ok(format('select public.set_system_admin_feature_entitlement(%L::uuid,%L::uuid,null,%L,true,now(),null,%L)',(select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),'social_publish','self-grant'),'42501','permission denied for function set_system_admin_feature_entitlement','a normal authenticated user cannot grant feature access');
reset role;

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select public.set_system_admin_feature_entitlement((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),(select user_id from admin_customer_fixture order by user_id limit 1),'social_publish',false,now()-interval '2 days',now()-interval '1 day','expired');
select public.set_system_admin_ai_limits((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),1,null);
reset role;
select set_config('request.jwt.claim.sub',(select user_id::text from admin_customer_fixture order by user_id limit 1),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from admin_customer_fixture order by user_id limit 1),'role','authenticated')::text,true);
set local role authenticated;
select is(public.system_admin_feature_access((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),(select user_id from admin_customer_fixture order by user_id limit 1),'social_publish'),true,'expired user override falls back to active organization access');
select ok(not public.system_admin_feature_access((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),(select user_id from admin_customer_fixture order by user_id limit 1),'gmail'),'feature not globally enabled is denied');
select ok(public.reserve_ai_usage((select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),1000,'test-model') is not null,'the first request reserves quota before provider work');
select throws_ok(format('select public.reserve_ai_usage(%L::uuid,%L::uuid,1,%L)',(select user_id from admin_customer_fixture order by user_id limit 1),(select organization_id from admin_customer_fixture order by user_id limit 1),'test-model'),'54000','AI concurrency protection limit reached; retry after active requests finish','pending work is blocked by the technical concurrency guard');
select ok(not has_function_privilege('authenticated','public.set_system_admin_customer_ai_limits(uuid,uuid,uuid,integer,integer,bigint,bigint,numeric,timestamptz,timestamptz)','EXECUTE'),'ordinary users cannot modify customer quotas');
select ok(has_function_privilege('service_role','public.reset_system_admin_ai_usage(uuid,uuid,uuid)','EXECUTE') and not has_function_privilege('authenticated','public.reset_system_admin_ai_usage(uuid,uuid,uuid)','EXECUTE'),'only guarded administrator APIs can reset quota counters');
reset role;
update auth.users set banned_until=now()+interval '1 day' where id=(select user_id from admin_customer_fixture order by user_id limit 1);
select set_config('request.jwt.claim.role','authenticated',true);
set local role authenticated;
select ok(not asystent_private.is_org_member((select organization_id from admin_customer_fixture order by user_id limit 1)),'a banned account loses tenant membership even with an existing JWT');
reset role;
select * from finish();
rollback;
