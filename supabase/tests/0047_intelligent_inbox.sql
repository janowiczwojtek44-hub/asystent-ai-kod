begin;
set local search_path = public, extensions, pg_temp;
create temp table inbox_fixture(label text primary key,user_id uuid,organization_id uuid);
insert into inbox_fixture values ('owner',gen_random_uuid(),null),('other',gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated',label||'-'||user_id::text||'@test.invalid','',now(),'{}','{}',now(),now() from inbox_fixture;
update inbox_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on inbox_fixture to authenticated;
select plan(10);
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.inbox_cases'::regclass),'inbox cases enforce RLS');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.inbox_categories'::regclass),'categories enforce RLS');
select ok(not has_table_privilege('authenticated','public.inbox_cases','DELETE'),'inbox cases cannot be hard deleted by clients');
select ok(not has_table_privilege('authenticated','public.inbox_case_history','UPDATE'),'history is immutable to clients');
select set_config('request.jwt.claim.sub',(select user_id::text from inbox_fixture where label='owner'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from inbox_fixture where label='owner'),'role','authenticated')::text,true);
set local role authenticated;
insert into public.inbox_categories(organization_id,category_key,name,description,created_by)
select organization_id,'premium','Klient premium','Pyta o ofertę premium',user_id from inbox_fixture where label='owner';
insert into public.inbox_cases(organization_id,channel,source_message_id,category_keys,summary,important_reason,status)
select organization_id,'gmail','message-1','{important,booking_deposit,premium}','Prosi o rezerwację','Wymaga zaliczki','waiting_payment' from inbox_fixture where label='owner';
select is((select count(*)::integer from public.inbox_cases),1,'a tenant can see its own inbox case');
select is((select count(*)::integer from public.inbox_cases where organization_id=(select organization_id from inbox_fixture where label='other')),0,'another tenant case is hidden');
select is((select count(*)::integer from public.inbox_categories),1,'a tenant admin can create a custom category');
select lives_ok(format('update public.inbox_cases set ai_paused=true where organization_id=%L::uuid',(select organization_id from inbox_fixture where label='owner')),'a tenant can hand off a conversation to a human');
reset role;
update public.organization_members set role='member' where user_id=(select user_id from inbox_fixture where label='owner');
select set_config('request.jwt.claim.sub',(select user_id::text from inbox_fixture where label='owner'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from inbox_fixture where label='owner'),'role','authenticated')::text,true);
set local role authenticated;
select throws_ok(format('insert into public.inbox_categories(organization_id,category_key,name,created_by) values (%L::uuid,''blocked'',''Blocked'',%L::uuid)',(select organization_id from inbox_fixture where label='owner'),(select user_id from inbox_fixture where label='owner')),
 '42501',null,'ordinary members cannot create organization categories');
select lives_ok(format('update public.inbox_cases set status=''resolved'' where organization_id=%L::uuid',(select organization_id from inbox_fixture where label='owner')),'ordinary members can update case status');
select * from finish();
rollback;
