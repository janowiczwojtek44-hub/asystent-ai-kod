begin;
set local search_path=public,extensions,pg_temp;
create temp table pkg_fixture(admin_id uuid, package_id uuid);
insert into pkg_fixture values(gen_random_uuid(), null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select admin_id,'authenticated','authenticated','pkg-admin-'||admin_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from pkg_fixture;
insert into public.system_admins(user_id) select admin_id from pkg_fixture;
insert into public.system_admin_packages(package_key,name,feature_keys,created_by)
select 'pgtap-pkg-update','Stara nazwa',array['ai_generation'],admin_id from pkg_fixture;
update pkg_fixture set package_id=(select package_id from public.system_admin_packages where package_key='pgtap-pkg-update');
grant select on pkg_fixture to service_role;

select plan(3);
select set_config('request.jwt.claims',jsonb_build_object('role','service_role')::text,true);
set local role service_role;
select lives_ok(
  format($$select public.update_system_admin_package(%L,%L,'Nowa nazwa',array['social_publish'])$$,(select admin_id from pkg_fixture),(select package_id from pkg_fixture)),
  'administrator can update a package name and feature list'
);
reset role;
select is((select feature_keys from public.system_admin_packages where package_key='pgtap-pkg-update'),array['social_publish'],'package feature list was replaced');
select is((select name from public.system_admin_packages where package_key='pgtap-pkg-update'),'Nowa nazwa','package name was updated');
select * from finish();
rollback;
