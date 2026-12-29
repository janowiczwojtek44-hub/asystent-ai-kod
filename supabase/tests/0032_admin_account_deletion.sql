begin;
set local search_path=public,extensions,pg_temp;
create temp table account_delete_fixture(actor_user_id uuid,target_user_id uuid,target_org_id uuid);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
values(gen_random_uuid(),'authenticated','authenticated','delete-admin-'||gen_random_uuid()::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now()),
      (gen_random_uuid(),'authenticated','authenticated','delete-target-'||gen_random_uuid()::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now());
insert into account_delete_fixture(actor_user_id,target_user_id,target_org_id)
select (select id from auth.users where email like 'delete-admin-%@test.invalid' order by created_at desc limit 1),
       (select id from auth.users where email like 'delete-target-%@test.invalid' order by created_at desc limit 1),
       (select m.organization_id from public.organization_members m where m.user_id=(select id from auth.users where email like 'delete-target-%@test.invalid' order by created_at desc limit 1) limit 1);
grant select on account_delete_fixture to service_role;
insert into public.system_admins(user_id,note) select actor_user_id,'local deletion fixture' from account_delete_fixture;

select plan(2);
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is(public.check_system_admin_user_deletion((select actor_user_id from account_delete_fixture),(select target_user_id from account_delete_fixture)),false,
  'account with an organization membership cannot be deleted even though the membership FK cascades');
reset role;
delete from public.organizations where id=(select target_org_id from account_delete_fixture);
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select is(public.check_system_admin_user_deletion((select actor_user_id from account_delete_fixture),(select target_user_id from account_delete_fixture)),true,
  'detached account with only safe cascade profile data can be deleted');
select * from finish();
rollback;
