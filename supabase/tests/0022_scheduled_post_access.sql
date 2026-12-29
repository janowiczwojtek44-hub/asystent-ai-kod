begin;
set local search_path=public,extensions,pg_temp;
create temp table schedule_access_fixture(label text primary key,user_id uuid not null,organization_id uuid,post_id uuid not null default gen_random_uuid());
insert into schedule_access_fixture(label,user_id) values('owner_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated',label||'-'||user_id::text||'@schedule.test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from schedule_access_fixture;
update schedule_access_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.organization_social_settings set publication_mode='approval' where organization_id in (select organization_id from schedule_access_fixture);
insert into public.social_posts(id,organization_id,body,platform,status,created_by)
select post_id,organization_id,'Ready post','facebook','approved',user_id from schedule_access_fixture;
grant select on schedule_access_fixture to authenticated;

select plan(7);
select ok(has_function_privilege('authenticated','public.cancel_scheduled_social_post(uuid,uuid)','EXECUTE')
  and not has_function_privilege('anon','public.cancel_scheduled_social_post(uuid,uuid)','EXECUTE'),
  'only authenticated organization managers can access schedule cancellation');
select set_config('request.jwt.claim.sub',(select user_id::text from schedule_access_fixture where label='owner_a'),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from schedule_access_fixture where label='owner_a'),'role','authenticated')::text,true);
set local role authenticated;
create temp table first_schedule as select public.enqueue_social_publication(
  (select organization_id from schedule_access_fixture where label='owner_a'),
  (select post_id from schedule_access_fixture where label='owner_a'),now()+interval '1 hour',gen_random_uuid()) as job_id;
select is((select status from public.social_posts where id=(select post_id from schedule_access_fixture where label='owner_a')),'scheduled','approved post is queued for its scheduled time');
select public.cancel_scheduled_social_post(
  (select organization_id from schedule_access_fixture where label='owner_a'),
  (select post_id from schedule_access_fixture where label='owner_a'));
select is((select status from public.social_posts where id=(select post_id from schedule_access_fixture where label='owner_a')),'approved','cancelling restores the post to approved without deleting it');
reset role;
select is((select status from public.social_schedule_jobs where id=(select job_id from first_schedule)),'failed','cancelled job history is retained as a terminal record');
select is((select error_code from public.social_schedule_jobs where id=(select job_id from first_schedule)),'cancelled_by_user','cancellation reason is recorded');
set local role authenticated;
create temp table second_schedule as select public.enqueue_social_publication(
  (select organization_id from schedule_access_fixture where label='owner_a'),
  (select post_id from schedule_access_fixture where label='owner_a'),now()+interval '2 hours',gen_random_uuid()) as job_id;
select isnt((select job_id from second_schedule),(select job_id from first_schedule),'a cancelled post can be safely scheduled again');
select set_config('request.jwt.claim.sub',(select user_id::text from schedule_access_fixture where label='owner_b'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from schedule_access_fixture where label='owner_b'),'role','authenticated')::text,true);
select throws_ok(format('select public.enqueue_social_publication(%L::uuid,%L::uuid,now()+interval ''1 day'',gen_random_uuid())',
  (select organization_id from schedule_access_fixture where label='owner_a'),(select post_id from schedule_access_fixture where label='owner_a')),
  '42501',null,'a different organization cannot schedule this post');
select * from finish();
rollback;
