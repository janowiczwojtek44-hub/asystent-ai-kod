begin;
set local search_path=public,extensions,pg_temp;
create temp table scheduler_feature_fixture(user_id uuid primary key,organization_id uuid,post_id uuid,job_id uuid,publication_key uuid,second_post_id uuid,second_job_id uuid,second_publication_key uuid);
insert into scheduler_feature_fixture(user_id,post_id,job_id,publication_key,second_post_id,second_job_id,second_publication_key)
values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','scheduler-feature-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()
from scheduler_feature_fixture;
update scheduler_feature_fixture f set organization_id=m.organization_id
from public.organization_members m where m.user_id=f.user_id;
grant select on scheduler_feature_fixture to service_role;

select plan(6);
update public.system_feature_flags set enabled=true where feature_key='social_publish';
update public.organization_social_settings set publication_mode='approval'
where organization_id=(select organization_id from scheduler_feature_fixture);
insert into public.system_admins(user_id,note)
select user_id,'pgTAP fixture' from scheduler_feature_fixture;
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select organization_id,'social_publish',true,now()-interval '1 hour',now()+interval '1 day',user_id
from scheduler_feature_fixture;
insert into public.social_posts(id,organization_id,body,platform,status,scheduled_at,created_by)
select post_id,organization_id,'Feature-gated scheduled post','facebook','scheduled',now()-interval '1 second',user_id
from scheduler_feature_fixture;
insert into public.social_schedule_jobs(id,organization_id,post_id,platform,idempotency_key,scheduled_at,next_attempt_at)
select job_id,organization_id,post_id,'facebook',publication_key,now()-interval '1 second',now()-interval '1 second'
from scheduler_feature_fixture;
insert into public.social_publications(organization_id,post_id,platform,status,idempotency_key)
select organization_id,post_id,'facebook','queued',publication_key from scheduler_feature_fixture;

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is(public.system_admin_resolve_feature_access(
  (select organization_id from scheduler_feature_fixture),(select user_id from scheduler_feature_fixture),'social_publish'),
  true,'a current organization entitlement permits the service worker');
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is((select count(*)::integer from public.claim_due_social_jobs(10,120)),1,
  'the worker claims a due post while its feature entitlement is active');
reset role;
update public.organization_feature_entitlements set ends_at=now()-interval '1 second'
where organization_id=(select organization_id from scheduler_feature_fixture) and feature_key='social_publish';
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is(public.system_admin_resolve_feature_access(
  (select organization_id from scheduler_feature_fixture),(select user_id from scheduler_feature_fixture),'social_publish'),
  false,'an expired organization entitlement denies worker access');
reset role;
insert into public.social_posts(id,organization_id,body,platform,status,scheduled_at,created_by)
select second_post_id,organization_id,'Expired feature queued post','facebook','scheduled',now()-interval '1 second',user_id
from scheduler_feature_fixture;
insert into public.social_schedule_jobs(id,organization_id,post_id,platform,idempotency_key,scheduled_at,next_attempt_at)
select second_job_id,organization_id,second_post_id,'facebook',second_publication_key,now()-interval '1 second',now()-interval '1 second'
from scheduler_feature_fixture;
insert into public.social_publications(organization_id,post_id,platform,status,idempotency_key)
select organization_id,second_post_id,'facebook','queued',second_publication_key from scheduler_feature_fixture;
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is((select count(*)::integer from public.claim_due_social_jobs(10,120)),0,
  'the worker refuses a new due job after its feature entitlement expires');
reset role;
select is((select status from public.social_schedule_jobs where id=(select second_job_id from scheduler_feature_fixture)),
  'queued','the expired-feature job stays queued and is not sent to a provider');
select ok((select status='leased' from public.social_schedule_jobs where id=(select job_id from scheduler_feature_fixture))
  and (select status='publishing' from public.social_posts where id=(select post_id from scheduler_feature_fixture)),
  'an already claimed job keeps its lease when entitlement later expires');
select * from finish();
rollback;
