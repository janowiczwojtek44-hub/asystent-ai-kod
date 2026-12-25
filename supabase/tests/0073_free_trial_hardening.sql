begin;
set local search_path=public,extensions,pg_temp;
create temp table trial_fixture(label text primary key,user_id uuid not null,email text not null,organization_id uuid);
insert into trial_fixture(label,user_id,email) values
  ('owner_x',gen_random_uuid(),'owner-x-'||gen_random_uuid()||'@test.invalid'),
  ('admin_y',gen_random_uuid(),'admin-y-'||gen_random_uuid()||'@test.invalid'),
  ('revoked_r',gen_random_uuid(),'revoked-r-'||gen_random_uuid()||'@test.invalid'),
  ('limited_l',gen_random_uuid(),'limited-l-'||gen_random_uuid()||'@test.invalid'),
  ('member_m',gen_random_uuid(),'member-m-'||gen_random_uuid()||'@test.invalid'),
  ('paid_p',gen_random_uuid(),'paid-p-'||gen_random_uuid()||'@test.invalid'),
  ('early_e',gen_random_uuid(),'early-e-'||gen_random_uuid()||'@test.invalid'),
  ('dup_1',gen_random_uuid(),'pgtap.trial.dup+promo@gmail.com'),
  ('dup_2',gen_random_uuid(),'PgtapTrialDup@googlemail.com'),
  ('owner_z',gen_random_uuid(),'owner-z-'||gen_random_uuid()||'@test.invalid');
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated',email,'',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from trial_fixture;
update trial_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.system_feature_flags set enabled=true where feature_key='social_publish';
update public.organization_members set role='admin' where user_id=(select user_id from trial_fixture where label='admin_y');
-- revoked_r: administrator removed the package (open-ended deny override)
insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
select organization_id,user_id,'social_publish',false,now()-interval '1 day',null,user_id from trial_fixture where label='revoked_r';
-- limited_l: administrator set manual AI limits
insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,starts_at,ends_at,updated_by)
select organization_id,user_id,5,now()-interval '1 day',null,user_id from trial_fixture where label='limited_l';
-- member_m also belongs to owner_x's organisation as a plain member
insert into public.organization_members(organization_id,user_id,role)
select (select organization_id from trial_fixture where label='owner_x'),user_id,'member' from trial_fixture where label='member_m';
insert into public.system_admin_packages(package_key,name,feature_keys,created_by)
select 'pgtap-paid-later','Plan płatny',array['social_publish'],user_id from trial_fixture where label='paid_p';
grant select on trial_fixture to authenticated;

create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from trial_fixture where label=target),true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from trial_fixture where label=target),'role','authenticated')::text,true);
end $$;
create function pg_temp.uid(target text) returns uuid language sql as $$ select user_id from trial_fixture where label=target $$;

select plan(13);

select pg_temp.act_as('admin_y'); set local role authenticated;
select throws_ok('select public.start_free_trial()','P0001','not_owner','an administrator who is not the owner cannot start the trial');
select is(public.get_free_trial_status()->>'status','unavailable','an administrator sees the trial as unavailable');
reset role;

select pg_temp.act_as('revoked_r'); set local role authenticated;
select is(public.get_free_trial_status()->>'status','unavailable','a user whose package was revoked is not offered a trial');
select throws_ok('select public.start_free_trial()','P0001','trial_unavailable','a revoked user cannot lift the revocation with a trial');
reset role;

select pg_temp.act_as('limited_l'); set local role authenticated;
select throws_ok('select public.start_free_trial()','P0001','trial_unavailable','a trial never overwrites limits set by an administrator');
reset role;

select pg_temp.act_as('owner_x'); set local role authenticated;
select public.start_free_trial();
reset role;
select ok(not exists(select 1 from public.user_feature_overrides o where o.user_id=pg_temp.uid('owner_x') and not o.enabled),
  'the trial only grants features and never writes disabling overrides');
select ok((select l.daily_request_limit is not null and l.monthly_request_limit is not null from public.user_ai_limits l where l.user_id=pg_temp.uid('owner_x')),
  'trial AI usage is capped');

select pg_temp.act_as('member_m'); set local role authenticated;
select isnt(public.get_free_trial_status()->>'status','active','other members do not see the owner''s trial as their own');
reset role;

select pg_temp.act_as('paid_p'); set local role authenticated;
select public.start_free_trial();
reset role;
insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
select (select package_id from public.system_admin_packages where package_key='pgtap-paid-later'),organization_id,null,now(),now()+interval '30 days',user_id
from trial_fixture where label='paid_p';
select pg_temp.act_as('paid_p'); set local role authenticated;
select is(public.get_free_trial_status()->>'status','has_plan','a plan paid during the trial replaces the trial status');
reset role;

select pg_temp.act_as('early_e'); set local role authenticated;
select public.start_free_trial();
reset role;
update public.system_admin_package_assignments set starts_at=now()-interval '1 hour',ends_at=now()-interval '1 minute' where user_id=pg_temp.uid('early_e');
select pg_temp.act_as('early_e'); set local role authenticated;
select is(public.get_free_trial_status()->>'status','used','a trial ended early by an administrator is not reported as active');
reset role;

select pg_temp.act_as('dup_1'); set local role authenticated;
select public.start_free_trial();
reset role;
select pg_temp.act_as('dup_2'); set local role authenticated;
select throws_ok('select public.start_free_trial()','P0001','trial_used','the same mailbox cannot claim a second trial through a new account');
reset role;

update public.system_admin_packages set active=false where is_trial;
select pg_temp.act_as('owner_z'); set local role authenticated;
select throws_ok('select public.start_free_trial()','P0001','trial_unavailable','a switched-off trial package stops new trials cleanly');
select is(public.get_free_trial_status()->>'status','unavailable','a switched-off trial is reported as unavailable');
reset role;

select * from finish();
rollback;
