begin;
set local search_path=public,extensions,pg_temp;
-- Terminy innych firm z tej samej bazy nie mogą wejść w drogę; na końcu wszystko się cofa.
update public.visit_openings set status='closed' where status in ('new','offered');

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','gap-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='member_a';
update public.system_feature_flags set enabled=true where feature_key='google_calendar';
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select organization_id,'google_calendar',true,now()-interval '1 day',null,user_id from fx where label in ('owner_a','owner_b')
on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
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
create function pg_temp.state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.at_hour(days integer, hours numeric) returns timestamptz language sql as $$
  select (((now() at time zone 'Europe/Warsaw')::date + days)::timestamp + make_interval(mins => (hours*60)::integer)) at time zone 'Europe/Warsaw' $$;
create function pg_temp.id(n integer) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid $$;
/** Wizyta numer n: dzień, godzina, czy chce wcześniej. */
create function pg_temp.visit(n integer, days integer, hours numeric, earlier boolean default false, state text default 'booked', firm text default 'owner_a', mail text default 'auto', price integer default 18000) returns void language sql as $$
  insert into public.visits(id,organization_id,service_id,resource_id,title,starts_at,ends_at,status,wants_earlier,contact_name,contact_email,price_gr,created_at)
  values(pg_temp.id(n),pg_temp.org(firm),case when firm='owner_a' then pg_temp.id(900) else pg_temp.id(901) end,case when firm='owner_a' then pg_temp.id(800) end,'Strzyżenie',pg_temp.at_hour(days,hours),pg_temp.at_hour(days,hours+1),state,earlier,'Osoba '||n,
    case mail when 'auto' then 'osoba'||n||'@test.invalid' else nullif(mail,'') end,price,now()-interval '5 days'+make_interval(mins=>n)) $$;
create function pg_temp.cancel(n integer, who text default 'client') returns void language sql as $$
  update public.visits set status='cancelled',cancelled_by=who,cancelled_at=now(),attention=case when who='client' then 'cancelled' end where id=pg_temp.id(n) $$;
create function pg_temp.openings() returns text language sql as $$
  select coalesce(string_agg(cause||':'||status,' ' order by created_at,starts_at,cause,status),'-') from public.visit_openings where organization_id=pg_temp.org('owner_a') $$;
create function pg_temp.offer(opening uuid, people integer[]) returns integer language sql as $$
  select public.send_visit_offers(opening,(select jsonb_agg(jsonb_build_object('visit_id',pg_temp.id(p),'starts_at',o.starts_at,'ends_at',o.ends_at,'recipient','osoba'||p||'@test.invalid','subject','Zwolnił się termin','body','Bierzesz?')) from unnest(people) p, public.visit_openings o where o.id=opening)) $$;

insert into public.booking_settings(organization_id,trade,mode,fill_gaps,auto_confirm) select organization_id,'fryzjer','visits',true,false from fx where label in ('owner_a','owner_b');
insert into public.booking_services(id,organization_id,name,duration_min,price_gr) values(pg_temp.id(900),pg_temp.org('owner_a'),'Strzyżenie',60,18000),(pg_temp.id(901),pg_temp.org('owner_b'),'Strzyżenie',60,18000);
insert into public.booking_resources(id,organization_id,kind,name) values(pg_temp.id(800),pg_temp.org('owner_a'),'person','Kasia');
insert into public.organization_integrations(organization_id,provider,connection_status) values(pg_temp.org('owner_a'),'imap_mail','connected')
  on conflict (organization_id,provider) do update set connection_status='connected';

select plan(54);

-- ------------------------------------------------------------ uprawnienia
select is((select column_default from information_schema.columns where table_schema='public' and table_name='booking_settings' and column_name='fill_gaps'),'false','the option is off until the owner turns it on');
select ok((select bool_and(relrowsecurity and relforcerowsecurity) from pg_class where oid in ('public.visit_openings'::regclass,'public.visit_offers'::regclass)),'row security is on and forced on both tables');
select ok(not has_function_privilege('authenticated','public.claim_visit_opening()','execute') and not has_function_privilege('authenticated','public.send_visit_offers(uuid,jsonb)','execute')
  and not has_function_privilege('authenticated','public.get_visit_offer(uuid)','execute') and not has_function_privilege('authenticated','public.take_visit_offer(uuid,uuid,uuid[])','execute'),'only the server sends offers and gives slots away');
select ok(not has_function_privilege('anon','public.offer_freed_slot(uuid)','execute') and has_function_privilege('authenticated','public.offer_freed_slot(uuid)','execute'),'asking for offers needs a signed-in person');
select ok(not has_function_privilege('service_role','asystent_private.waiting_for_slot(uuid,timestamptz,uuid)','execute') and not has_function_privilege('authenticated','asystent_private.open_freed_slot(public.visits,text)','execute'),'the helpers are private');

-- ------------------------------------------------------------ kiedy termin szuka chętnych
select pg_temp.act_as_server();
select pg_temp.visit(1,3,14); select pg_temp.cancel(1);
select is(pg_temp.openings(),'-','nobody waits, so nothing happens');
select pg_temp.visit(2,6,10,true); select pg_temp.visit(3,7,10,true); select pg_temp.visit(4,8,10,true,'booked','owner_a','');
select pg_temp.visit(5,9,10,true,'pending'); select pg_temp.visit(6,1,10,true); select pg_temp.visit(7,10,10); select pg_temp.visit(8,9,12,true,'booked','owner_b');
select pg_temp.visit(10,3,14); select pg_temp.cancel(10);
select is(pg_temp.openings(),'cancelled:new','a visit cancelled by the client becomes an opening');
select is((select count(*)::integer from asystent_private.waiting_for_slot(pg_temp.org('owner_a'),pg_temp.at_hour(3,14),pg_temp.id(10))),2,'only sure and later visits of people with e-mail who want to come earlier');
update public.visits set status='booked',cancelled_by=null,cancelled_at=null where id=pg_temp.id(10);
select is(pg_temp.openings(),'cancelled:closed','an undone cancellation takes the slot back');
select pg_temp.cancel(10,'deadline');
select is(pg_temp.openings(),'cancelled:closed cancelled:new','a booking lost for a missing deposit counts too');
select pg_temp.visit(11,3,16); select pg_temp.cancel(11,'owner');
select is((select count(*)::integer from public.visit_openings where visit_id=pg_temp.id(11)),0,'when the owner cancels, the hour may not be free at all, so nobody is asked');
insert into public.visits(id,organization_id,kind,title,starts_at,ends_at,status,contact_email) values(pg_temp.id(12),pg_temp.org('owner_a'),'stay','Pokój',pg_temp.at_hour(4,15),pg_temp.at_hour(6,11),'booked','gosc@test.invalid');
select pg_temp.cancel(12);
select is((select count(*)::integer from public.visit_openings where visit_id=pg_temp.id(12)),0,'stays are not offered');
insert into public.visits(id,organization_id,service_id,title,starts_at,ends_at,status) values(pg_temp.id(13),pg_temp.org('owner_a'),pg_temp.id(900),'Dawno',now()-interval '3 hours',now()-interval '2 hours','booked');
select pg_temp.cancel(13);
select is((select count(*)::integer from public.visit_openings where visit_id=pg_temp.id(13)),0,'the past can not be filled');

-- Przełożenie przez klienta też zostawia lukę, przesunięcie w kalendarzu przez właściciela nie.
select pg_temp.visit(14,4,9);
select is(public.move_visit_online(pg_temp.id(14),pg_temp.at_hour(4,11),pg_temp.at_hour(4,12),array[pg_temp.id(800)])->>'ok','true','a client moves the visit');
select is((select cause||':'||status||':'||(starts_at=pg_temp.at_hour(4,9))::text from public.visit_openings where visit_id=pg_temp.id(14)),'moved:new:true','the hour left behind looks for somebody too');
select pg_temp.act_as('owner_a');
set local role authenticated;
update public.visits set starts_at=pg_temp.at_hour(4,12),ends_at=pg_temp.at_hour(4,13),moved_at=clock_timestamp() where id=pg_temp.id(14);
select is((select count(*)::integer from public.visit_openings where visit_id=pg_temp.id(14)),1,'the owner rearranging the day sends nothing to anybody');

-- ------------------------------------------------------------ prośba właściciela i cudze firmy
select is(public.offer_freed_slot(pg_temp.id(11)),2,'the owner can ask for offers after an own cancellation');
select is(public.offer_freed_slot(pg_temp.id(11)),2,'asking twice is harmless');
select is((select count(*)::integer from public.visit_openings where visit_id=pg_temp.id(11)),1,'and makes only one opening');
select is(public.offer_freed_slot(pg_temp.id(7)),0,'a visit that still stands is not offered');
select is(pg_temp.state(format('select public.offer_freed_slot(%L)',pg_temp.id(8))),'42501','nor can anybody touch a visit of another company');
select is(pg_temp.state('update public.visit_openings set status=''closed'''),'42501','people from the company only read');
select is(pg_temp.state('delete from public.visit_offers'),'42501','also the offers');
reset role;
select pg_temp.act_as('member_a');
set local role authenticated;
select ok((select count(*)>0 from public.visit_openings),'an employee sees the openings');
select is(pg_temp.state(format('select public.offer_freed_slot(%L)',pg_temp.id(11))),'42501','but does not send them');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select count(*)::integer from public.visit_openings),0,'another company sees nothing');
reset role;
set local role anon;
select is(pg_temp.state('select 1 from public.visit_openings'),'42501','nothing without signing in');
reset role;

-- ------------------------------------------------------------ rozsyłanie
select pg_temp.act_as_server();
update public.visit_openings set status='closed' where organization_id=pg_temp.org('owner_a') and visit_id is distinct from pg_temp.id(10);
create function public.test_clock() returns timestamptz language sql stable as $$ select current_setting('test.clock')::timestamptz $$;
do $do$ begin execute replace(pg_get_functiondef('public.claim_visit_opening()'::regprocedure),'now()','public.test_clock()'); end $do$;
create function pg_temp.claimed(clock timestamptz) returns jsonb language plpgsql as $$ begin perform set_config('test.clock',clock::text,true); return public.claim_visit_opening(); end $$;
-- Wszystko odwołane wczoraj, więc dwie minuty na cofnięcie już minęły.
update public.visit_openings set created_at=pg_temp.at_hour(1,11) where status='new';
select is(pg_temp.claimed(pg_temp.at_hour(1,11)+interval '1 minute'),null,'two minutes for a change of mind');
select is(pg_temp.claimed(pg_temp.at_hour(1,22)),null,'nobody gets a message at night');
create temp table claimed as select pg_temp.claimed(pg_temp.at_hour(1,12)) as j;
select is((select string_agg(c->>'visit_id',',') from claimed, jsonb_array_elements(j->'candidates') c),pg_temp.id(2)||','||pg_temp.id(3),'both waiting people are listed, the first to book goes first');
select is((select (c->>'to')||' '||(c->>'channel')||' '||(c->>'serviceId') from claimed, jsonb_array_elements(j->'candidates') c limit 1),'osoba2@test.invalid imap_email '||pg_temp.id(900),'with everything the message needs');
select is(pg_temp.claimed(pg_temp.at_hour(1,12)+interval '3 minutes'),null,'one opening is never handled twice at once');
select ok(pg_temp.claimed(pg_temp.at_hour(1,12)+interval '11 minutes') is not null,'after a failure it comes back');

create function pg_temp.opening() returns uuid language sql as $$ select (j->>'id')::uuid from claimed $$;
select is(pg_temp.offer(pg_temp.opening(),array[2,3,8]),2,'offers go to own clients only');
select is(pg_temp.offer(pg_temp.opening(),array[2,3]),0,'and only once');
select is((select count(*)||' '||min(channel)||' '||bool_and(status='scheduled')::text from public.scheduled_messages where organization_id=pg_temp.org('owner_a') and kind='visit' and subject='Zwolnił się termin'),'2 imap_email true','the e-mails wait in the queue of the company');
select is(public.get_visit_offer(pg_temp.id(2))->>'state','open','the page of the visit shows the offer');
select is(public.get_visit_offer(pg_temp.id(7)),null,'and nothing to those who did not ask');

-- ------------------------------------------------------------ kto pierwszy, ten ma
select is(public.take_visit_offer(pg_temp.id(7),pg_temp.opening(),array[pg_temp.id(800)])->>'code','not_found','somebody without an offer can not take the slot');
select pg_temp.visit(15,12,10,true);
create temp table won as select public.take_visit_offer(pg_temp.id(3),pg_temp.opening(),array[pg_temp.id(800)]) as j;
select is((select (j->>'ok')||' '||(j->>'status')||' '||(j->>'recovered_gr') from won),'true booked 18000','the first click wins and the visit stays sure even in a company that confirms by hand');
select is((select (starts_at=pg_temp.at_hour(3,14))::text||' '||wants_earlier||' '||attention from public.visits where id=pg_temp.id(3)),'true false moved','the visit moves and the wish is fulfilled');
select is((select status||' '||offered||' '||recovered_gr||' '||(taken_visit_id=pg_temp.id(3))::text from public.visit_openings where id=pg_temp.opening()),'taken 2 18000 true','the company knows who and how much');
select is(public.take_visit_offer(pg_temp.id(3),pg_temp.opening(),array[pg_temp.id(800)])->>'ok','true','a second click of the same person is not an error');
select is(public.take_visit_offer(pg_temp.id(2),pg_temp.opening(),array[pg_temp.id(800)])->>'code','gone','the next person learns that somebody was faster');
select is((select (starts_at=pg_temp.at_hour(6,10))::text||' '||wants_earlier from public.visits where id=pg_temp.id(2)),'true true','and keeps the old visit and the place in the queue');
select is(public.get_visit_offer(pg_temp.id(2))->>'state','gone','the page says so too');
select is((select status||' '||coalesce(recovered_gr::text,'-') from public.visit_openings where visit_id=pg_temp.id(3) and cause='moved'),'new -','the hour the winner left looks for the next person, without counting the money twice');
select pg_temp.cancel(15,'owner');

-- Ktoś zapisał tam klienta ręcznie, zanim kliknięto link.
update public.visit_openings set status='closed' where visit_id=pg_temp.id(3);
select pg_temp.visit(20,5,9); select pg_temp.cancel(20);
create function pg_temp.next() returns uuid language sql as $$ select id from public.visit_openings where visit_id=pg_temp.id(20) $$;
select is(pg_temp.offer(pg_temp.next(),array[2]),1,'the second offer of the day');
select pg_temp.visit(21,5,9);
select is(public.take_visit_offer(pg_temp.id(2),pg_temp.next(),array[pg_temp.id(800)])->>'code','gone','a slot filled by hand is not taken twice');
select is((select answer from public.visit_offers where opening_id=pg_temp.next() and visit_id=pg_temp.id(2)),'gone','and the offer does not come back');
-- Trzecia propozycja w ciągu doby już nie przychodzi. Wieczorem pytamy o jutrzejszy ranek, bo w nocy nikt nie dostaje wiadomości.
update public.visit_openings set status='closed' where status='new';
select pg_temp.visit(22,5,15); select pg_temp.cancel(22);
update public.visit_openings set created_at=now()-interval '1 hour' where visit_id=pg_temp.id(22);
select is((select jsonb_array_length(pg_temp.claimed(case when now()<pg_temp.at_hour(0,20) then greatest(now(),pg_temp.at_hour(0,12)) else pg_temp.at_hour(1,10) end)->'candidates')),0,'two offers a day are enough for one person');
select is(public.send_visit_offers((select id from public.visit_openings where visit_id=pg_temp.id(22)),'[]'),0,'nobody left to ask');
select is((select status from public.visit_openings where visit_id=pg_temp.id(22)),'closed','so the opening is closed');

-- Wyłączona opcja i brak planu
update public.booking_settings set fill_gaps=false where organization_id=pg_temp.org('owner_a');
select pg_temp.visit(23,5,17); select pg_temp.cancel(23);
select is((select count(*)::integer from public.visit_openings where visit_id=pg_temp.id(23)),0,'with the option off nothing happens by itself');

select * from finish();
rollback;
