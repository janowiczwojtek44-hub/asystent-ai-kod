begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','links-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
-- member_a pracuje w firmie A
delete from public.organization_members where user_id=(select user_id from fx where label='member_a');
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='member_a';
update fx set organization_id=(select organization_id from fx where label='owner_a') where label='member_a';
grant select on fx to authenticated, service_role;

create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from fx where label=target),true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from fx where label=target),'role','authenticated')::text,true);
end $$;
create function pg_temp.insert_state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.affected(statement text) returns integer language plpgsql as $$
declare n integer; begin execute statement; get diagnostics n = row_count; return n; end $$;

-- Te same rzeczy w obu firmach: numer kończący się na a należy do firmy A, na b do firmy B.
create temp table ids(name text primary key,a uuid default gen_random_uuid(),b uuid default gen_random_uuid());
insert into ids(name) values('case'),('service'),('visit'),('quote'),('message');
grant select on ids to authenticated, service_role;
insert into public.inbox_cases(id,organization_id,channel,source_message_id) select a,pg_temp.org('owner_a'),'gmail','links-a' from ids where name='case' union all select b,pg_temp.org('owner_b'),'gmail','links-b' from ids where name='case';
insert into public.quote_services(id,organization_id,name,unit) select a,pg_temp.org('owner_a'),'Usługa','szt' from ids where name='service' union all select b,pg_temp.org('owner_b'),'Usługa','szt' from ids where name='service';
insert into public.visits(id,organization_id,starts_at,ends_at) select a,pg_temp.org('owner_a'),now()+interval '40 days',now()+interval '40 days 1 hour' from ids where name='visit' union all select b,pg_temp.org('owner_b'),now()+interval '40 days',now()+interval '40 days 1 hour' from ids where name='visit';

select plan(24);

-- ------------------------------------------------------------ plik z galerii leży w katalogu swojej firmy
create function pg_temp.asset(path text) returns text language sql as $$
  select pg_temp.insert_state(format('insert into public.social_media_assets(organization_id,storage_path,mime_type,byte_size) values(%L,%L,''image/jpeg'',10)',pg_temp.org('owner_a'),path)) $$;
select is(pg_temp.asset(pg_temp.org('owner_a')||'/zdjecie.jpg'),'ok','a photo in the company folder is accepted');
select is(pg_temp.asset(pg_temp.org('owner_b')||'/zdjecie.jpg'),'23514','a photo of another company cannot be added to the gallery');
select is(pg_temp.asset(pg_temp.org('owner_a')||'/../'||pg_temp.org('owner_b')||'/zdjecie.jpg'),'23514','a path cannot climb out of the company folder');
select is(pg_temp.asset('zdjecie.jpg'),'23514','a path without the company folder is refused');
select is(pg_temp.insert_state(format('update public.social_media_assets set storage_path=%L where organization_id=%L',pg_temp.org('owner_b')||'/inne.jpg',pg_temp.org('owner_a'))),'23514','a saved photo cannot be pointed at another company');

-- ------------------------------------------------------------ powiązania tylko w obrębie jednej firmy
create function pg_temp.quote(number text,column_name text,target uuid) returns text language sql as $$
  select pg_temp.insert_state(format('insert into public.quotes(organization_id,number,%I) values(%L,%L,%L)',column_name,pg_temp.org('owner_a'),number,target)) $$;
select is(pg_temp.quote('L/1','inbox_case_id',(select b from ids where name='case')),'23503','an offer cannot point to a message of another company');
select is(pg_temp.quote('L/2','service_id',(select b from ids where name='service')),'23503','an offer cannot use a service of another company');
select is(pg_temp.quote('L/3','inbox_case_id',(select a from ids where name='case')),'ok','an offer can point to an own message');
select is(pg_temp.quote('L/4','service_id',(select a from ids where name='service')),'ok','an offer can use an own service');

create function pg_temp.message(target uuid) returns text language sql as $$
  select pg_temp.insert_state(format('insert into public.scheduled_messages(organization_id,created_by,channel,recipient,body,send_at,visit_id) values(%L,%L,''gmail'',''klient@test.invalid'',''Przypomnienie'',now(),%L)',pg_temp.org('owner_a'),(select user_id from fx where label='owner_a'),target)) $$;
select is(pg_temp.message((select b from ids where name='visit')),'23503','a reminder cannot belong to a visit of another company');
select is(pg_temp.message((select a from ids where name='visit')),'ok','a reminder can belong to an own visit');

insert into public.quotes(id,organization_id,number) select a,pg_temp.org('owner_a'),'L/5' from ids where name='quote' union all select b,pg_temp.org('owner_b'),'L/5' from ids where name='quote';
create function pg_temp.event(target uuid) returns text language sql as $$
  select pg_temp.insert_state(format('insert into public.quote_events(organization_id,quote_id,event_type) values(%L,%L,''created'')',pg_temp.org('owner_a'),target)) $$;
select is(pg_temp.event((select b from ids where name='quote')),'23503','the history of an offer cannot be written to another company');
select is(pg_temp.event((select a from ids where name='quote')),'ok','the history of an own offer works');

-- ------------------------------------------------------------ usuwanie działa jak dotąd
delete from public.inbox_cases where id=(select a from ids where name='case');
delete from public.quote_services where id=(select a from ids where name='service');
select is((select count(*)::integer from public.quotes where organization_id=pg_temp.org('owner_a') and number in ('L/3','L/4') and inbox_case_id is null and service_id is null),2,'offers stay when their message or service is removed');
delete from public.visits where id=(select a from ids where name='visit');
select is((select count(*)::integer from public.scheduled_messages where organization_id=pg_temp.org('owner_a') and recipient='klient@test.invalid' and visit_id is null),1,'a message stays when its visit is removed');
delete from public.quotes where id=(select a from ids where name='quote');
select is((select count(*)::integer from public.quote_events where organization_id=pg_temp.org('owner_a')),0,'the history goes away together with the offer');

-- ------------------------------------------------------------ skrzynka: pracownik czyta, zmienia właściciel i administrator
insert into public.inbox_cases(id,organization_id,channel,source_message_id,message_body) select a,pg_temp.org('owner_a'),'gmail','links-a2','Czy jest termin?' from ids where name='message';
create function pg_temp.answer(target uuid) returns integer language sql as $$ select pg_temp.affected(format('update public.inbox_cases set reply_draft=''Zmienione'',reply_status=''approved'' where id=%L',target)) $$;
create function pg_temp.history(target uuid,label text) returns text language sql as $$
  select pg_temp.insert_state(format('insert into public.inbox_case_history(organization_id,case_id,actor_user_id,event_type) values(%L,%L,%L,''reply_approved'')',pg_temp.org('owner_a'),target,(select user_id from fx where fx.label=$2))) $$;
select pg_temp.act_as('member_a');
set local role authenticated;
select is((select count(*)::integer from public.inbox_cases where organization_id=pg_temp.org('owner_a')),1,'an employee still sees the inbox of the company');
select is(pg_temp.answer((select a from ids where name='message')),0,'an employee cannot approve or change a reply past the application');
select is(pg_temp.insert_state(format('insert into public.inbox_cases(organization_id,channel,source_message_id) values(%L,''gmail'',''podrobiona'')',pg_temp.org('owner_a'))),'42501','an employee cannot add a made-up message');
select is(pg_temp.history((select a from ids where name='message'),'member_a'),'42501','an employee cannot write to the history of a message');
reset role;
select pg_temp.act_as('owner_a');
set local role authenticated;
select is(pg_temp.answer((select a from ids where name='message')),1,'the owner can change a reply');
select is(pg_temp.history((select a from ids where name='message'),'owner_a'),'ok','the owner writes to the history');
select is(pg_temp.history((select a from ids where name='message'),'member_a'),'42501','nobody writes to the history in the name of someone else');
select is(pg_temp.answer((select b from ids where name='case')),0,'the owner of one company cannot touch the inbox of another');
reset role;

select * from finish();
rollback;
