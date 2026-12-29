begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','assistant-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
delete from public.organization_members where user_id=(select user_id from fx where label='member_a');
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='member_a';
update public.system_feature_flags set enabled=true where feature_key='google_calendar';
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select organization_id,'google_calendar',true,now()-interval '1 day',null,user_id from fx where label in ('owner_a','owner_b')
on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
insert into public.business_profiles(organization_id,business_name) select organization_id,'Firma '||label from fx where label in ('owner_a','owner_b') on conflict (organization_id) do nothing;
grant select on fx to authenticated, service_role;

create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from fx where label=target),true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from fx where label=target),'role','authenticated')::text,true);
end $$;
create function pg_temp.act_as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claim.role','service_role',true);
  perform set_config('request.jwt.claims','{"role":"service_role"}',true);
end $$;
create function pg_temp.rid(n integer) returns uuid language sql as $$ select ('00000000-0000-4000-9106-'||lpad(n::text,12,'0'))::uuid $$;
insert into public.booking_settings(organization_id,trade,mode,online_enabled,slug,auto_confirm) values
  (pg_temp.org('owner_a'),'fryzjer','visits',true,'asystent-a-0106',true),(pg_temp.org('owner_b'),'fryzjer','visits',true,'asystent-b-0106',true);
insert into public.booking_services(id,organization_id,name,duration_min,price_gr,online,is_active) values(pg_temp.rid(1),pg_temp.org('owner_a'),'Strzyżenie',60,8000,true,true);
-- Rezerwacja na za tyle dni; assistant null = zwykła strona, starsza wersja aplikacji.
create function pg_temp.book(days integer, assistant boolean, tel text) returns jsonb language sql as $$
  select public.book_visit_online(pg_temp.org('owner_a'),jsonb_build_object('kind','visit','service_id',pg_temp.rid(1),'title','Strzyżenie','price_gr',8000,'starts_at',date_trunc('day',now())+make_interval(days=>days,hours=>10),'ends_at',date_trunc('day',now())+make_interval(days=>days,hours=>11),
    'name','Anna Nowak','phone',tel,'came_from','asystent') || case when assistant is null then '{}'::jsonb else jsonb_build_object('by_assistant',assistant) end) $$;

select plan(12);

select is((select ai_booking from public.booking_settings where organization_id=pg_temp.org('owner_a')),false,'assistants cannot book until the owner says so');
select col_not_null('public','booking_settings','ai_booking','the switch is never undefined');
select ok(not has_function_privilege('anon','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('authenticated','public.book_visit_online(uuid,jsonb)','execute') and has_function_privilege('service_role','public.book_visit_online(uuid,jsonb)','execute'),'online booking still belongs to the server');

select pg_temp.act_as_server();
set local role service_role;
select is(pg_temp.book(3,true,'+48600100201')->>'code','assistant_off','the database refuses an assistant when the switch is off');
select is(pg_temp.book(3,false,'+48600100202')->>'ok','true','a client who came from an assistant still books on the page');
select is(pg_temp.book(4,null,'+48600100203')->>'ok','true','older application code keeps working');
reset role;
select is((select count(*)::integer from public.visits where organization_id=pg_temp.org('owner_a')),2,'the refused booking left nothing behind');

select pg_temp.act_as('member_a');
set local role authenticated;
update public.booking_settings set ai_booking=true where organization_id=pg_temp.org('owner_a');
reset role;
select is((select ai_booking from public.booking_settings where organization_id=pg_temp.org('owner_a')),false,'an employee cannot turn it on');
select pg_temp.act_as('owner_b');
set local role authenticated;
update public.booking_settings set ai_booking=true where organization_id=pg_temp.org('owner_a');
reset role;
select is((select ai_booking from public.booking_settings where organization_id=pg_temp.org('owner_a')),false,'another company cannot turn it on either');
select pg_temp.act_as('owner_a');
set local role authenticated;
update public.booking_settings set ai_booking=true where organization_id=pg_temp.org('owner_a');
reset role;
select is((select ai_booking from public.booking_settings where organization_id=pg_temp.org('owner_a')),true,'the owner can');

select pg_temp.act_as_server();
set local role service_role;
select is(pg_temp.book(5,true,'+48600100204')->>'ok','true','now the assistant can book');
reset role;
select is((select v.came_from from public.visits v join public.clients c on c.id=v.client_id where v.organization_id=pg_temp.org('owner_a') and c.phone='+48600100204'),'asystent','and the visit says where it came from');

select * from finish();
rollback;
