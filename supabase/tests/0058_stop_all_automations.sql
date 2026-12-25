begin;
set local search_path=public,extensions,pg_temp;
create temp table stop_fixture(label text primary key,user_id uuid not null,organization_id uuid,post_id uuid not null default gen_random_uuid());
insert into stop_fixture(label,user_id) values('owner_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated',label||'-'||user_id::text||'@stop.test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from stop_fixture;
update stop_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.organization_social_settings set publication_mode='approval' where organization_id in (select organization_id from stop_fixture);
insert into public.social_posts(id,organization_id,body,platform,status,created_by)
select post_id,organization_id,'Ready post','facebook','approved',user_id from stop_fixture;
insert into public.organization_automation_settings(organization_id,automation_key,enabled,mode,interval_minutes,timezone,weekdays,active_start,active_end,quiet_hours_enabled,automation_consent,next_run_at)
select organization_id,'gmail_monitor',true,'monitor',120,'Europe/Warsaw',array[1,2,3,4,5,6,7]::smallint[],'08:00','20:00',true,true,now()+interval '1 hour' from stop_fixture;
grant select on stop_fixture to authenticated;

select plan(9);
select ok(has_function_privilege('authenticated','public.stop_all_automations(uuid)','EXECUTE')
  and not has_function_privilege('anon','public.stop_all_automations(uuid)','EXECUTE'),
  'only authenticated users can call the emergency stop');

select set_config('request.jwt.claim.sub',(select user_id::text from stop_fixture where label='owner_a'),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from stop_fixture where label='owner_a'),'role','authenticated')::text,true);
set local role authenticated;
create temp table scheduled as select public.enqueue_social_publication(
  (select organization_id from stop_fixture where label='owner_a'),
  (select post_id from stop_fixture where label='owner_a'),now()+interval '1 hour',gen_random_uuid()) as job_id;

select throws_ok(format('select public.stop_all_automations(%L::uuid)',(select organization_id from stop_fixture where label='owner_b')),
  '42501',null,'a user cannot stop automations of another organization');

create temp table stop_result as select public.stop_all_automations((select organization_id from stop_fixture where label='owner_a')) as result;
select is((select (result->>'gmail_automations_stopped')::int from stop_result),1,'the Gmail schedule is reported as stopped');
select is((select (result->>'scheduled_publications_cancelled')::int from stop_result),1,'queued publication is reported as cancelled');
reset role;

select is((select enabled from public.organization_automation_settings where organization_id=(select organization_id from stop_fixture where label='owner_a')),false,'Gmail automation is disabled');
select ok((select next_run_at is null and mode='off' from public.organization_automation_settings where organization_id=(select organization_id from stop_fixture where label='owner_a')),'no future run remains scheduled');
select is((select error_code from public.social_schedule_jobs where id=(select job_id from scheduled)),'stopped_by_user','queued publication job is kept as a terminal record');
select is((select status from public.social_posts where id=(select post_id from stop_fixture where label='owner_a')),'approved','post returns to approved instead of being deleted');
select is((select enabled from public.organization_automation_settings where organization_id=(select organization_id from stop_fixture where label='owner_b')),true,'other organizations keep their automations');
select * from finish();
rollback;
