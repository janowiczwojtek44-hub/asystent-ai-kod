-- Profile privacy and update checks for migration 0002.
begin;
set local search_path = public, extensions, pg_temp;
create temp table profile_fixtures(label text primary key,user_id uuid);
insert into profile_fixtures values('one',gen_random_uuid()),('two',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated',label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from profile_fixtures;
grant select on profile_fixtures to authenticated;
select plan(8);
select ok((select relrowsecurity from pg_class where oid='public.profiles'::regclass),'profiles has RLS enabled');
select ok(has_table_privilege('authenticated','public.profiles','SELECT') and has_column_privilege('authenticated','public.profiles','display_name','UPDATE'),'authenticated users have profile read and update grants');
select set_config('request.jwt.claim.sub',(select user_id::text from profile_fixtures where label='one'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from profile_fixtures where label='one'),'role','authenticated')::text,true);
set local role authenticated;
select is((select count(*)::integer from public.profiles),1,'a user sees only their own profile');
select is((select count(*)::integer from public.profiles where id=(select user_id from profile_fixtures where label='two')),0,'another user profile is hidden');
select lives_ok(format('update public.profiles set display_name=%L where id=%L::uuid','Profile One',(select user_id from profile_fixtures where label='one')),'a user can update their own profile');
select lives_ok(format('update public.profiles set display_name=%L where id=%L::uuid','Cross user write',(select user_id from profile_fixtures where label='two')),'a cross-user profile update is filtered by RLS');
reset role;
select is((select display_name from public.profiles where id=(select user_id from profile_fixtures where label='one')),'Profile One','the own-profile update is persisted');
select is((select display_name from public.profiles where id=(select user_id from profile_fixtures where label='two')),'','the cross-user update did not change the other profile');
select * from finish();
rollback;
