begin;
set local search_path=public,extensions,pg_temp;
create temp table ai_limit_fixture(user_id uuid primary key,organization_id uuid);
insert into ai_limit_fixture values(gen_random_uuid(),null),(gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','limit-'||user_id::text||'@usage.test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from ai_limit_fixture;
update ai_limit_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on ai_limit_fixture to authenticated,service_role;
insert into public.organization_ai_limits(organization_id,monthly_request_limit,monthly_token_limit)
select organization_id,case when row_number() over(order by user_id)=1 then 1 else null end,
  case when row_number() over(order by user_id)=1 then 5000 else 500 end from ai_limit_fixture;

-- AI na własnym kluczu wymaga planu, próby albo dostępu nadanego ręcznie (0112)
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,updated_by) select organization_id,'ai_generation',true,now()-interval '1 day',user_id from ai_limit_fixture on conflict(organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
select plan(7);
select ok(has_function_privilege('authenticated','public.reserve_ai_usage(uuid,uuid,integer)','EXECUTE')
  and not has_function_privilege('authenticated','public.finish_ai_usage_reservation(uuid)','EXECUTE'),
  'clients can reserve within their tenant but cannot forge reservation completion');
select ok(not has_table_privilege('authenticated','public.organization_ai_limits','SELECT')
  and not has_table_privilege('authenticated','public.ai_usage_reservations','SELECT'),
  'limit and reservation tables are not directly available to API users');
select set_config('request.jwt.claim.sub',(select user_id::text from ai_limit_fixture order by user_id limit 1),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from ai_limit_fixture order by user_id limit 1),'role','authenticated')::text,true);
set local role authenticated;
create temp table test_reservation as select public.reserve_ai_usage((select user_id from ai_limit_fixture order by user_id limit 1),(select organization_id from ai_limit_fixture order by user_id limit 1),1000) id;
grant select on test_reservation to service_role;
select throws_ok(format('select public.reserve_ai_usage(%L::uuid,%L::uuid,1000)',
  (select user_id from ai_limit_fixture order by user_id limit 1),(select organization_id from ai_limit_fixture order by user_id limit 1)),
  '54000','AI concurrency protection limit reached; retry after active requests finish','concurrent in-flight work is blocked by the technical concurrency guard');
reset role;
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
insert into public.ai_usage(organization_id,user_id,operation,model,input_tokens,output_tokens,estimated_cost_usd,status)
select organization_id,user_id,'generation','test-model',600,400,null,'succeeded' from ai_limit_fixture order by user_id limit 1;
select public.finish_ai_usage_reservation((select id from test_reservation));
reset role;
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claim.sub',(select user_id::text from ai_limit_fixture order by user_id limit 1),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from ai_limit_fixture order by user_id limit 1),'role','authenticated')::text,true);
set local role authenticated;
select lives_ok(format('select public.reserve_ai_usage(%L::uuid,%L::uuid,1000)',
  (select user_id from ai_limit_fixture order by user_id limit 1),(select organization_id from ai_limit_fixture order by user_id limit 1)),
  'completed BYOK provider calls do not consume a product request quota');
select throws_ok(format('select public.reserve_ai_usage(%L::uuid,%L::uuid,1000)',
  (select user_id from ai_limit_fixture order by user_id limit 1),gen_random_uuid()),
  '42501','Active organization membership required','a user cannot reserve quota for another organization');
select set_config('request.jwt.claim.sub',(select user_id::text from ai_limit_fixture order by user_id desc limit 1),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from ai_limit_fixture order by user_id desc limit 1),'role','authenticated')::text,true);
select lives_ok(format('select public.reserve_ai_usage(%L::uuid,%L::uuid,1000)',
  (select user_id from ai_limit_fixture order by user_id desc limit 1),(select organization_id from ai_limit_fixture order by user_id desc limit 1)),
  'BYOK reservations are not blocked by product token budgets');
select ok(has_function_privilege('service_role','public.get_system_admin_ai_limits(uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.set_system_admin_ai_limits(uuid,uuid,integer,bigint)','EXECUTE'),
  'system-wide quota inspection and updates are service-only');
select * from finish();
rollback;
