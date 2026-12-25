begin;
set local search_path=public,extensions,pg_temp;
create temp table auth_package_fixture(user_id uuid primary key,organization_id uuid);
insert into auth_package_fixture values(gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','signup-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from auth_package_fixture;
update auth_package_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on auth_package_fixture to authenticated;

select plan(6);
select ok(exists(select 1 from pg_trigger where tgrelid='auth.users'::regclass and tgname='on_auth_user_created_organization' and not tgisinternal),'signup organization trigger is installed');
select is((select count(*)::integer from public.organizations where id=(select organization_id from auth_package_fixture)),1,'signup created exactly one organization');
select is((select role from public.organization_members where organization_id=(select organization_id from auth_package_fixture) and user_id=(select user_id from auth_package_fixture)),'owner','signup assigned the creator as owner');
select is((select count(*)::integer from public.business_profiles where organization_id=(select organization_id from auth_package_fixture)),1,'signup created the company profile');
select ok((select relrowsecurity from pg_class where oid='public.organization_members'::regclass),'organization memberships retain RLS');

select set_config('request.jwt.claim.sub',(select user_id::text from auth_package_fixture),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from auth_package_fixture),'role','authenticated')::text,true);
set local role authenticated;
select ok(not public.system_admin_feature_access((select user_id from auth_package_fixture),(select organization_id from auth_package_fixture),(select user_id from auth_package_fixture),'ai_generation'),'a new user without a package has no feature entitlement');
reset role;
select * from finish();
rollback;
