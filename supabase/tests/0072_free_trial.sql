begin;
set local search_path=public,extensions,pg_temp;
create temp table trial_fixture(label text primary key,user_id uuid not null,organization_id uuid);
insert into trial_fixture(label,user_id) values('owner_a',gen_random_uuid()),('member_c',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','trial-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from trial_fixture;
update trial_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.organization_members set role='member' where user_id=(select user_id from trial_fixture where label='member_c');
update public.system_feature_flags set enabled=true where feature_key='social_publish';
-- owner_b already pays for a plan
insert into public.system_admin_packages(package_key,name,feature_keys,created_by)
select 'pgtap-paid-plan','Plan płatny',array['social_publish'],user_id from trial_fixture where label='owner_b';
insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
select (select package_id from public.system_admin_packages where package_key='pgtap-paid-plan'),organization_id,null,now()-interval '1 day',now()+interval '30 days',user_id
from trial_fixture where label='owner_b';
grant select on trial_fixture to authenticated;

create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from trial_fixture where label=target),true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from trial_fixture where label=target),'role','authenticated')::text,true);
end $$;

select plan(12);

select pg_temp.act_as('owner_a');
set local role authenticated;
select is(public.get_free_trial_status()->>'status','available','a new owner can start a free trial');
select ok(
  (select ends between now()+interval '14 days'-interval '1 minute' and now()+interval '14 days'+interval '1 minute'
   from (select public.start_free_trial() as ends offset 0) started),
  'the trial lasts exactly fourteen days'
);
select ok(public.system_admin_feature_access((select user_id from trial_fixture where label='owner_a'),(select organization_id from trial_fixture where label='owner_a'),(select user_id from trial_fixture where label='owner_a'),'social_publish'),
  'an active trial grants the trial package features');
select is(public.get_free_trial_status()->>'status','active','status reports the running trial');
select ok((public.get_free_trial_status()->>'endsAt') is not null,'status exposes the trial end');
select throws_ok('select public.start_free_trial()','P0001','trial_used','a trial cannot be started twice');
select throws_ok('insert into public.free_trial_claims(user_id,organization_id,assignment_id,ends_at) values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),now())',
  '42501',null,'clients cannot write trial claims directly');
reset role;

select pg_temp.act_as('member_c');
set local role authenticated;
select throws_ok('select public.start_free_trial()','P0001','not_owner','only an owner or administrator can start the trial');
select is(public.get_free_trial_status()->>'status','unavailable','members see the trial as unavailable');
reset role;

select pg_temp.act_as('owner_b');
set local role authenticated;
select throws_ok('select public.start_free_trial()','P0001','has_plan','an organisation with a paid plan does not get a trial');
reset role;

-- the trial ends
update public.system_admin_package_assignments set starts_at=now()-interval '4 days',ends_at=now()-interval '1 minute'
where user_id=(select user_id from trial_fixture where label='owner_a');
update public.user_feature_overrides set starts_at=now()-interval '4 days',ends_at=now()-interval '1 minute'
where user_id=(select user_id from trial_fixture where label='owner_a');
update public.free_trial_claims set started_at=now()-interval '4 days',ends_at=now()-interval '1 minute'
where user_id=(select user_id from trial_fixture where label='owner_a');
-- od 0089 próba daje funkcje także całej firmie, z tą samą datą końca
update public.organization_feature_entitlements set starts_at=now()-interval '4 days', ends_at=now()-interval '1 minute'
where organization_id=(select organization_id from trial_fixture where label='owner_a') and note='Okres próbny 14 dni';
select pg_temp.act_as('owner_a');
set local role authenticated;
select ok(not public.system_admin_feature_access((select user_id from trial_fixture where label='owner_a'),(select organization_id from trial_fixture where label='owner_a'),(select user_id from trial_fixture where label='owner_a'),'social_publish'),
  'access ends with the trial');
select is(public.get_free_trial_status()->>'status','used','an expired trial is reported as used');
reset role;

select * from finish();
rollback;
