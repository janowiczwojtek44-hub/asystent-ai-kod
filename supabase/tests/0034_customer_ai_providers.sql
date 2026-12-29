begin;
set local search_path=public,extensions,pg_temp;
create temp table byok_budget_fixture(user_id uuid primary key,organization_id uuid);
insert into byok_budget_fixture values(gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','byok-budget-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from byok_budget_fixture;
update byok_budget_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.system_ai_platform_budget(singleton,monthly_budget_usd,updated_by)
select true,0,user_id from byok_budget_fixture
on conflict(singleton) do update set monthly_budget_usd=excluded.monthly_budget_usd,updated_by=excluded.updated_by;
grant select on byok_budget_fixture to authenticated;

-- AI na własnym kluczu wymaga planu, próby albo dostępu nadanego ręcznie (0112)
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,updated_by) select organization_id,'ai_generation',true,now()-interval '1 day',user_id from byok_budget_fixture on conflict(organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
select plan(10);
select ok((select enabled and not experimental from public.ai_provider_controls where provider='openrouter'),
  'OpenRouter is on: every plan and trial writes on the server key');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.organization_ai_providers'::regclass),
  'organization provider credentials are protected by forced RLS');
select ok(not has_table_privilege('authenticated','public.organization_ai_providers','SELECT')
  and not has_table_privilege('anon','public.organization_ai_providers','SELECT'),
  'browser roles cannot read encrypted credentials');
select ok(not has_table_privilege('authenticated','public.ai_provider_controls','SELECT')
  and not has_table_privilege('authenticated','public.ai_provider_model_controls','UPDATE'),
  'browser roles cannot change global provider/model controls');
select ok(has_column_privilege('authenticated','public.ai_usage','provider','SELECT'),
  'provider usage remains visible only through existing tenant-scoped AI usage policies');
select ok(exists(select 1 from pg_constraint c where c.conrelid='public.ai_provider_audit'::regclass and c.contype='c'
  and pg_get_constraintdef(c.oid) like '%request_succeeded%'
  and pg_get_constraintdef(c.oid) like '%request_failed%'
  and pg_get_constraintdef(c.oid) like '%disconnected%'),
  'provider audit captures lifecycle, tests and request outcomes without secrets');
select ok(not has_table_privilege('authenticated','public.ai_provider_admin_audit','SELECT'),
  'platform provider controls and audit are private from customers');
select set_config('request.jwt.claim.sub',(select user_id::text from byok_budget_fixture),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from byok_budget_fixture),'role','authenticated')::text,true);
set local role authenticated;
select ok(public.reserve_ai_usage((select user_id from byok_budget_fixture),(select organization_id from byok_budget_fixture),100,'byok:openrouter:openrouter/free') is not null,
  'BYOK request/token quota can be reserved without platform model pricing or platform budget');
reset role;
select is((select reserved_cost_usd from public.ai_usage_reservations where organization_id=(select organization_id from byok_budget_fixture)),0::numeric,
  'BYOK reservation does not book a cost against the platform budget');
select set_config('request.jwt.claim.sub',(select user_id::text from byok_budget_fixture),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from byok_budget_fixture),'role','authenticated')::text,true);
set local role authenticated;
select ok(to_regprocedure('public.byok_ai_feature_access(uuid,uuid)') is not null
  and position('daily_request_limit' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))=0
  and position('monthly_cost_limit_usd' in pg_get_functiondef('public.reserve_ai_usage(uuid,uuid,integer,text)'::regprocedure))=0,
  'BYOK usage reservation ignores all product request, token, and cost budgets');
reset role;
select * from finish();
rollback;
