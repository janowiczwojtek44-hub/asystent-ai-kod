begin;
set local search_path = public, extensions, pg_temp;

create temp table analytics_fixture (user_id uuid primary key, organization_id uuid);
insert into analytics_fixture values (gen_random_uuid(), null);
insert into auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','analytics-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()
from analytics_fixture;
update analytics_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.social_posts(organization_id,body,platform,status,created_by)
select organization_id,'Test published','facebook','published',user_id from analytics_fixture;
insert into public.ai_usage(organization_id,user_id,operation,model,input_tokens,output_tokens,status,provider,feature,input_tokens_available,output_tokens_available)
select organization_id,user_id,'generation','test/free',10,5,'succeeded','openrouter','content_generation',true,true from analytics_fixture;
insert into public.ai_usage(organization_id,user_id,operation,model,input_tokens,output_tokens,status,provider,feature,input_tokens_available,output_tokens_available)
select organization_id,user_id,'revision','test/free',0,0,'failed','openrouter','social_post_revision',false,false from analytics_fixture;
grant select on analytics_fixture to authenticated;

select plan(8);
select ok(not has_function_privilege('anon','public.get_organization_analytics(uuid,timestamp with time zone,timestamp with time zone,text,text)','EXECUTE'),
  'anonymous users cannot execute organization analytics');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.ai_usage'::regclass),
  'AI usage keeps forced tenant RLS');
select set_config('request.jwt.claim.sub',(select user_id::text from analytics_fixture),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from analytics_fixture),'role','authenticated')::text,true);
set local role authenticated;
select is((public.get_organization_analytics(
  (select organization_id from analytics_fixture),now()-interval '1 day',now()+interval '1 day',null,null)->'posts'->>'total')::bigint,
  1::bigint,'an owner receives its organization post aggregate');
select is((public.get_organization_analytics(
  (select organization_id from analytics_fixture),now()-interval '1 day',now()+interval '1 day',null,null)->'ai'->>'requests')::bigint,
  2::bigint,'an owner receives its organization AI aggregate');
select is((public.get_organization_analytics(
  (select organization_id from analytics_fixture),now()-interval '1 day',now()+interval '1 day',null,null)->'ai'->>'fully_measured_token_requests')::bigint,
  1::bigint,'token totals identify only provider-measured requests');
select throws_ok(format('select public.get_organization_analytics(%L::uuid,now(),now()-interval ''1 day'',null,null)',(select organization_id from analytics_fixture)),
  '22023','Invalid analytics date range','invalid date windows are rejected');
select throws_ok(format('select public.get_organization_analytics(%L::uuid,now()-interval ''1 day'',now(),''twitter'',null)',(select organization_id from analytics_fixture)),
  '22023','Invalid analytics platform','platform filters are allow-listed');
reset role;
update public.organization_members set role='member' where user_id=(select user_id from analytics_fixture);
select set_config('request.jwt.claim.sub',(select user_id::text from analytics_fixture),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from analytics_fixture),'role','authenticated')::text,true);
set local role authenticated;
select throws_ok(format('select public.get_organization_analytics(%L::uuid,now()-interval ''1 day'',now(),null,null)',(select organization_id from analytics_fixture)),
  '42501','Owner or administrator required','ordinary members cannot read analytics');
select * from finish();
rollback;
