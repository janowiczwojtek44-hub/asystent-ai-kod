begin;
set local search_path=public,extensions,pg_temp;
create temp table byok_isolation_fixture(user_id uuid primary key,organization_id uuid);
insert into byok_isolation_fixture values(gen_random_uuid(),null),(gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','byok-isolation-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from byok_isolation_fixture;
update byok_isolation_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.organization_ai_providers(organization_id,provider,encrypted_api_key,model,connection_status,cost_consent_at,updated_by)
select organization_id,'openrouter',repeat('x',64),'provider-managed','connected',now(),user_id from byok_isolation_fixture;
insert into public.organization_ai_task_models(organization_id,task_key,provider,model,updated_by)
select organization_id,'post_generation','openrouter','test-model',user_id from byok_isolation_fixture;
grant select on byok_isolation_fixture to authenticated;

select plan(16);
select ok((select count(*)=7 from (values ('openai'),('anthropic'),('gemini'),('mistral'),('deepseek'),('xai'),('openrouter')) required(provider)
  where exists(select 1 from public.ai_provider_controls c where c.provider=required.provider)),
  'provider control catalog includes all seven supported providers');
select ok(exists(select 1 from pg_class where oid='public.organization_ai_task_models'::regclass and relrowsecurity and relforcerowsecurity),
  'task model selections enforce RLS');
select ok(not has_table_privilege('authenticated','public.organization_ai_task_models','SELECT')
  and not has_table_privilege('anon','public.organization_ai_task_models','SELECT'),
  'browser roles cannot query server-managed model selections');
select ok(exists(select 1 from pg_constraint where conrelid='public.organization_ai_task_models'::regclass and contype='f'),
  'task model selection is tied to an organization-owned provider credential');
select ok(exists(select 1 from information_schema.columns where table_schema='public' and table_name='organization_ai_providers' and column_name='cost_consent_at'),
  'provider billing consent is stored per organization credential');
select ok(to_regprocedure('public.byok_ai_feature_access(uuid,uuid)') is not null,
  'BYOK feature guard exists independently of the global model toggle');
select ok(position('system_feature_flags' in pg_get_functiondef('public.byok_ai_feature_access(uuid,uuid)'::regprocedure))=0,
  'BYOK feature guard does not depend on global AI enablement');
select ok(position('active_user_requests>=1' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))>0
  and position('active_org_requests>=25' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))>0,
  'technical throttle allows one active request per user and bounds organization concurrency');
select ok(position('daily_request_limit' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))=0
  and position('monthly_token_limit' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))=0
  and position('monthly_cost_limit_usd' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))=0,
  'customer BYOK is not blocked by administrator request, token, or cost budgets');
select ok(position('allow_fallbacks' in pg_get_functiondef('public.store_scheduled_ai_suggestions(uuid,uuid,uuid,jsonb,integer,integer,numeric)'::regprocedure))=0,
  'scheduled suggestion persistence does not invoke provider fallback');

select set_config('request.jwt.claim.sub',(select user_id::text from byok_isolation_fixture order by user_id limit 1),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from byok_isolation_fixture order by user_id limit 1),'role','authenticated')::text,true);
set local role authenticated;
select throws_ok(format('select encrypted_api_key from public.organization_ai_providers where organization_id=%L::uuid',
  (select organization_id from byok_isolation_fixture order by user_id desc limit 1)),
  '42501','permission denied for table organization_ai_providers','a member cannot read another organization API key');
select throws_ok(format('update public.organization_ai_providers set encrypted_api_key=repeat(''z'',64) where organization_id=%L::uuid',
  (select organization_id from byok_isolation_fixture order by user_id desc limit 1)),
  '42501','permission denied for table organization_ai_providers','a member cannot replace another organization API key');
select throws_ok(format('select model from public.organization_ai_task_models where organization_id=%L::uuid',
  (select organization_id from byok_isolation_fixture order by user_id desc limit 1)),
  '42501','permission denied for table organization_ai_task_models','a member cannot read another organization task model');
select throws_ok(format('update public.organization_ai_task_models set model=''attacker-model'' where organization_id=%L::uuid',
  (select organization_id from byok_isolation_fixture order by user_id desc limit 1)),
  '42501','permission denied for table organization_ai_task_models','a member cannot change another organization task model');
select throws_ok(format('select cost_consent_at from public.organization_ai_providers where organization_id=%L::uuid',
  (select organization_id from byok_isolation_fixture order by user_id desc limit 1)),
  '42501','permission denied for table organization_ai_providers','a member cannot read another organization cost consent');
select throws_ok(format('update public.organization_ai_providers set cost_consent_at=null where organization_id=%L::uuid',
  (select organization_id from byok_isolation_fixture order by user_id desc limit 1)),
  '42501','permission denied for table organization_ai_providers','a member cannot change another organization cost consent');
reset role;
select * from finish();
rollback;
