begin;
set local search_path=public,extensions,pg_temp;
create temp table schedule_entitlement_fixture(user_id uuid primary key,organization_id uuid,post_id uuid not null default gen_random_uuid());
insert into schedule_entitlement_fixture(user_id) values(gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','claim-'||user_id::text||'@schedule.test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from schedule_entitlement_fixture;
update schedule_entitlement_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.organization_social_settings set publication_mode='approval' where organization_id=(select organization_id from schedule_entitlement_fixture);
insert into public.social_posts(id,organization_id,body,platform,status,created_by)
select post_id,organization_id,'Post must not publish after access expires','facebook','approved',user_id from schedule_entitlement_fixture;
grant select on schedule_entitlement_fixture to authenticated,service_role;
select plan(3);
select set_config('request.jwt.claim.sub',(select user_id::text from schedule_entitlement_fixture),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from schedule_entitlement_fixture),'role','authenticated')::text,true);
set local role authenticated;
select public.enqueue_social_publication((select organization_id from schedule_entitlement_fixture),(select post_id from schedule_entitlement_fixture),now()+interval '1 hour',gen_random_uuid());
select is((select status from public.social_posts where id=(select post_id from schedule_entitlement_fixture)),'scheduled','job starts queued while the organization has access');
reset role;
update public.social_schedule_jobs set scheduled_at=now()-interval '1 second',next_attempt_at=now()-interval '1 second'
where organization_id=(select organization_id from schedule_entitlement_fixture);
insert into public.organization_access(organization_id,enabled,valid_until,reason,updated_by)
select organization_id,false,null,'private note',user_id from schedule_entitlement_fixture;
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is((select count(*) from public.claim_due_social_jobs(10,300)),0::bigint,'worker does not claim work for a disabled organization');
reset role;
select is((select status from public.social_schedule_jobs where organization_id=(select organization_id from schedule_entitlement_fixture)),'queued','blocked job remains available for review or later reactivation');
select * from finish();
rollback;
