begin;
set local search_path = public, extensions, pg_temp;
create temp table suggestion_fixture (user_id uuid primary key, organization_id uuid);
insert into suggestion_fixture values (gen_random_uuid(), null);
insert into auth.users (id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','suggestions-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()
from suggestion_fixture;
update suggestion_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on suggestion_fixture to service_role;
select plan(10);
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.social_suggestion_jobs'::regclass),
  'suggestion job queue has forced RLS');
select ok(not has_table_privilege('authenticated','public.social_suggestion_jobs','SELECT'),
  'authenticated users cannot read the private scheduler queue');
select ok(not has_function_privilege('authenticated','public.claim_due_ai_suggestion_jobs(integer)','EXECUTE'),
  'authenticated users cannot claim suggestion jobs');
select ok(has_function_privilege('service_role','public.claim_due_ai_suggestion_jobs(integer)','EXECUTE'),
  'service role can claim due suggestion jobs');
select ok(not has_function_privilege('authenticated','public.reserve_scheduled_ai_usage(uuid,uuid,integer,text)','EXECUTE'),
  'authenticated users cannot bypass the normal AI reservation path');
select ok(not has_function_privilege('authenticated','public.store_scheduled_ai_suggestions(uuid,uuid,uuid,jsonb,integer,integer,numeric)','EXECUTE'),
  'authenticated users cannot impersonate scheduled AI output');
select ok(not exists(select 1 from pg_trigger where tgrelid='public.social_posts'::regclass and not tgisinternal and tgname ilike '%publish%'),
  'proposal storage does not install a publishing trigger');
select ok(exists(select 1 from pg_constraint where conrelid='public.social_posts'::regclass and conname='social_posts_suggestion_job_tenant_fk'),
  'suggestion references enforce tenant matching');
update public.organization_social_settings set suggestions_enabled=true,suggestions_next_run_at=now()-interval '1 minute',
  suggestions_updated_by=(select user_id from suggestion_fixture),suggestions_platforms='{facebook}',suggestions_per_platform=1
where organization_id=(select organization_id from suggestion_fixture);
select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
set local role service_role;
select is((select count(*) from public.claim_due_ai_suggestion_jobs(1)),1::bigint,
  'server scheduler creates and leases a due organization proposal job');
select is((select status from public.social_suggestion_jobs where organization_id=(select organization_id from suggestion_fixture)),'leased',
  'claimed proposal job is leased instead of published');
select * from finish();
rollback;
