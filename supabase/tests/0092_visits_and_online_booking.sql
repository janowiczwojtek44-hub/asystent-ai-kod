begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid()),('owner_c',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','visits-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
-- member_a pracuje w firmie A
delete from public.organization_members where user_id=(select user_id from fx where label='member_a');
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='member_a';
update fx set organization_id=(select organization_id from fx where label='owner_a') where label='member_a';
update public.system_feature_flags set enabled=true where feature_key='google_calendar';
-- plan mają firmy A i B, firma C nie
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select organization_id,'google_calendar',true,now()-interval '1 day',null,user_id from fx where label in ('owner_a','owner_b')
on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
delete from public.organization_feature_entitlements where organization_id=(select organization_id from fx where label='owner_c') and feature_key='google_calendar';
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
create function pg_temp.at_hour(days integer, hours numeric) returns timestamptz language sql as $$
  select (((now() at time zone 'Europe/Warsaw')::date + days)::timestamp + make_interval(mins => (hours*60)::integer)) at time zone 'Europe/Warsaw' $$;

-- Usuwanie w imieniu bieżącej roli: ile wierszy naprawdę zniknęło.
create function pg_temp.delete_clients(only_id uuid default null) returns integer language plpgsql as $$
declare n integer; begin delete from public.clients where only_id is null or id=only_id; get diagnostics n = row_count; return n; end $$;

-- Kod błędu, z jakim baza odrzuciła zapis.
create function pg_temp.insert_state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;

select plan(78);

-- ------------------------------------------------------------ uprawnienia do funkcji i tabel
select ok(not has_table_privilege('anon','public.clients','select') and not has_table_privilege('anon','public.visits','select') and not has_table_privilege('anon','public.booking_settings','select'),'anon has no access to booking tables');
select ok(has_function_privilege('service_role','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('authenticated','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('anon','public.book_visit_online(uuid,jsonb)','execute'),'only the server can book online');
select ok(not has_function_privilege('authenticated','public.move_visit_online(uuid,timestamptz,timestamptz,uuid[])','execute') and not has_function_privilege('authenticated','public.claim_visit_messages(integer)','execute') and not has_function_privilege('authenticated','public.get_visit_message(uuid,text)','execute'),'only the server can move visits and claim messages');
select is((select count(*)::integer from pg_class where relname in ('booking_settings','booking_resources','booking_services','clients','visits') and relrowsecurity and relforcerowsecurity),5,'RLS is enabled and forced on every booking table');

-- ------------------------------------------------------------ właściciel z planem
select pg_temp.act_as('owner_a');
set local role authenticated;
select lives_ok(format('insert into public.booking_settings(organization_id,trade) values(%L,%L)',pg_temp.org('owner_a'),'fryzjer'),'an owner with the plan can set up booking');
select lives_ok(format('insert into public.booking_resources(id,organization_id,name,position) values(%L,%L,%L,1),(%L,%L,%L,2)','00000000-0000-4000-8000-000000000001',pg_temp.org('owner_a'),'Ania','00000000-0000-4000-8000-000000000002',pg_temp.org('owner_a'),'Kasia'),'an owner can add people');
select lives_ok(format('insert into public.booking_services(id,organization_id,name,duration_min,price_gr,capacity,recall_days) values(%L,%L,%L,60,6000,1,35),(%L,%L,%L,60,3000,3,null)','00000000-0000-4000-8000-000000000011',pg_temp.org('owner_a'),'Strzyżenie','00000000-0000-4000-8000-000000000012',pg_temp.org('owner_a'),'Joga'),'an owner can add services');
select lives_ok(format('insert into public.clients(id,organization_id,name,phone,email) values(%L,%L,%L,%L,%L)','00000000-0000-4000-8000-000000000021',pg_temp.org('owner_a'),'Anna Nowak','+48600100200','anna@test.invalid'),'an owner can add a client');
select throws_ok(format('insert into public.clients(organization_id,name) values(%L,%L)',pg_temp.org('owner_b'),'Obcy'),'42501',null,'an owner cannot write to another company');
select throws_ok(format('insert into public.visits(organization_id,client_id,starts_at,ends_at) values(%L,%L,now(),now()+interval %L)',pg_temp.org('owner_b'),'00000000-0000-4000-8000-000000000021','1 hour'),'42501',null,'a visit cannot be created in another company');
select throws_ok(format('update public.booking_settings set online_enabled=true where organization_id=%L',pg_temp.org('owner_a')),'23514',null,'online booking needs a link first');
reset role;

-- ------------------------------------------------------------ oferta i wiadomość, z których powstała wizyta
insert into public.quotes(id,organization_id,number,status) values('00000000-0000-4000-8000-000000000061',pg_temp.org('owner_a'),'OF/T/1','zaakceptowana'),('00000000-0000-4000-8000-000000000062',pg_temp.org('owner_b'),'OF/T/1','zaakceptowana');
insert into public.inbox_cases(id,organization_id,channel,source_message_id) values('00000000-0000-4000-8000-000000000063',pg_temp.org('owner_b'),'gmail','visits-test');
select pg_temp.act_as('owner_a');
set local role authenticated;
select lives_ok(format('insert into public.visits(organization_id,kind,quote_id,starts_at,ends_at,status) values(%L,%L,%L,now()-interval %L,now()-interval %L,%L)',pg_temp.org('owner_a'),'visit','00000000-0000-4000-8000-000000000061','3 days','2 days','cancelled'),'a visit remembers the accepted quote');
select ok((select bool_and(state='23503') from (select pg_temp.insert_state(format('insert into public.visits(organization_id,%I,starts_at,ends_at) values(%L,%L,now(),now()+interval %L)',col,pg_temp.org('owner_a'),ref,'1 hour')) state
  from (values('quote_id','00000000-0000-4000-8000-000000000062'),('inbox_case_id','00000000-0000-4000-8000-000000000063')) as t(col,ref)) s),'a visit cannot point to a quote or a message of another company');
reset role;

-- ------------------------------------------------------------ pracownik, inna firma, firma bez planu
select pg_temp.act_as('member_a');
set local role authenticated;
select is((select count(*)::integer from public.clients),1,'a member can read clients of the company');
select throws_ok(format('insert into public.clients(organization_id,name) values(%L,%L)',pg_temp.org('owner_a'),'X'),'42501',null,'a member cannot add clients');
select is(pg_temp.delete_clients(),0,'a member cannot delete clients');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select count(*)::integer from public.clients)+(select count(*)::integer from public.booking_services)+(select count(*)::integer from public.booking_settings),0,'another company sees nothing');
select throws_ok(format('insert into public.visits(organization_id,client_id,starts_at,ends_at) values(%L,%L,now(),now()+interval %L)',pg_temp.org('owner_b'),'00000000-0000-4000-8000-000000000021','1 hour'),'23503',null,'a visit cannot point to a client of another company');
reset role;
select pg_temp.act_as('owner_c');
set local role authenticated;
select throws_ok(format('insert into public.booking_settings(organization_id) values(%L)',pg_temp.org('owner_c')),'42501',null,'without the plan nothing can be written');
reset role;

-- ------------------------------------------------------------ rezerwacja online
select pg_temp.act_as_server();
set local role service_role;
create function pg_temp.book(start_at timestamptz, who text, tel text, mail text, extra jsonb default '{}') returns jsonb language sql as $$
  select public.book_visit_online(pg_temp.org('owner_a'), jsonb_build_object('starts_at',start_at,'ends_at',start_at+interval '1 hour','name',who,'phone',tel,'email',mail,
    'service_id','00000000-0000-4000-8000-000000000011','candidates',jsonb_build_array('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002')) || extra) $$;
select is(pg_temp.book(pg_temp.at_hour(2,10),'Jan','+48600000001',null)->>'code','offline','booking is refused while the page is off');
update public.booking_settings set slug='salon-testowy',online_enabled=true where organization_id=pg_temp.org('owner_a');
select is(pg_temp.book(pg_temp.at_hour(2,10),'Jan','+48600000001',null)->>'resource_id','00000000-0000-4000-8000-000000000001','the first free person takes the visit');
select is(pg_temp.book(pg_temp.at_hour(2,10.5),'Ewa','+48600000002',null)->>'resource_id','00000000-0000-4000-8000-000000000002','an overlapping visit goes to the second person');
select is(pg_temp.book(pg_temp.at_hour(2,10.5),'Ola','+48600000003',null)->>'code','slot_taken','no double booking when everyone is busy');
select is(pg_temp.book(pg_temp.at_hour(2,10.5),'Ola','+48600000003',null,'{"service_id":"00000000-0000-4000-8000-000000000099"}')->>'code','service_unavailable','an unknown service is refused');
select is(pg_temp.book(now()-interval '1 hour','Ola','+48600000003',null)->>'code','out_of_range','the past cannot be booked');
select is(pg_temp.book(pg_temp.at_hour(2,12),'','+48600000003',null)->>'code','invalid','a name is required');
select is(pg_temp.book(pg_temp.at_hour(2,12),'Ola',null,null)->>'code','invalid','a phone or an e-mail is required');
-- znany telefon, inne nazwisko i e-mail: kartoteka bez zmian, dane tylko przy wizycie
select is(pg_temp.book(pg_temp.at_hour(3,9),'Ktoś Inny','+48600100200','ktos@test.invalid','{"marketing":true}')->>'ok','true','a known phone can book');
select is((select name||'|'||email||'|'||coalesce(marketing_consent_at::text,'brak') from public.clients where id='00000000-0000-4000-8000-000000000021'),'Anna Nowak|anna@test.invalid|brak','public booking never changes an existing client');
select is((select contact_name||'|'||contact_email||'|'||coalesce(contact_phone,'-') from public.visits where client_id='00000000-0000-4000-8000-000000000021'),'Ktoś Inny|ktos@test.invalid|-','differing contact data stays with the visit');
select is((select attention from public.visits where client_id='00000000-0000-4000-8000-000000000021'),'new','the owner sees a new booking');
-- blokada całej firmy
insert into public.visits(organization_id,kind,title,starts_at,ends_at) values(pg_temp.org('owner_a'),'block','Urlop',pg_temp.at_hour(4,0),pg_temp.at_hour(5,0));
select is(pg_temp.book(pg_temp.at_hour(4,10),'Ola','+48600000003',null)->>'code','slot_taken','a company-wide block closes the day');
-- zajęcia grupowe: 3 miejsca
select is((select count(*)::integer from generate_series(1,4) n where pg_temp.book(pg_temp.at_hour(6,18),'Osoba '||n,'+4860000010'||n,null,'{"service_id":"00000000-0000-4000-8000-000000000012"}')->>'ok'='true'),3,'a group class takes exactly as many people as it has seats');
select is((select count(distinct resource_id)::integer from public.visits where service_id='00000000-0000-4000-8000-000000000012'),1,'the whole group is led by one person');
insert into public.visits(organization_id,service_id,resource_id,title,starts_at,ends_at) values(pg_temp.org('owner_a'),'00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000002','Joga',pg_temp.at_hour(6,18),pg_temp.at_hour(6,19));
select is(pg_temp.book(pg_temp.at_hour(6,18),'Osoba 5','+48600000105',null,'{"service_id":"00000000-0000-4000-8000-000000000012"}')->>'resource_id','00000000-0000-4000-8000-000000000002','a second group opened by the owner takes the next person');
-- limit na adres sieciowy
select is((select count(*)::integer from generate_series(1,12) n where pg_temp.book(pg_temp.at_hour(7+n,9),'Bot '||n,'+486000003'||lpad(n::text,2,'0'),null,'{"request_hash":"abc"}')->>'ok'='true'),10,'one network address can make ten bookings a day');

-- ------------------------------------------------------------ zmiana terminu
select is(public.move_visit_online((select id from public.visits where organization_id=pg_temp.org('owner_a') and contact_name='Ktoś Inny'),pg_temp.at_hour(2,10.25),pg_temp.at_hour(2,11.25),array['00000000-0000-4000-8000-000000000001']::uuid[])->>'code','slot_taken','a visit cannot be moved onto a busy time');
select is(public.move_visit_online((select id from public.visits where organization_id=pg_temp.org('owner_a') and contact_name='Ktoś Inny'),pg_temp.at_hour(3,9.5),pg_temp.at_hour(3,10.5),array['00000000-0000-4000-8000-000000000001']::uuid[])->>'ok','true','a visit can move over its own old time');
select is((select attention from public.visits where organization_id=pg_temp.org('owner_a') and contact_name='Ktoś Inny'),'moved','the owner sees the change');

-- ------------------------------------------------------------ przypomnienia
reset role; -- przygotowanie danych jako administrator bazy; żądanie nadal „serwerowe” (auth.role() = service_role)
delete from public.visits where organization_id=pg_temp.org('owner_a');
insert into public.organization_integrations(organization_id,provider,connection_status) values(pg_temp.org('owner_a'),'google_gmail','connected');
update public.booking_settings set remind_day=false,remind_soon=true,remind_soon_min=120 where organization_id=pg_temp.org('owner_a');
insert into public.visits(id,organization_id,client_id,service_id,title,starts_at,ends_at,created_at)
values('00000000-0000-4000-8000-000000000031',pg_temp.org('owner_a'),'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000011','Strzyżenie',now()+interval '100 minutes',now()+interval '160 minutes',now()-interval '3 days');
select is((select count(*)::integer from public.claim_visit_messages(5) m where m->>'type'='remind_soon'),
  case when extract(hour from now() at time zone 'Europe/Warsaw') between 7 and 20 then 1 else 0 end,'a due reminder is claimed during the day');
select is((select count(*)::integer from public.claim_visit_messages(5) m where m->>'type'='remind_soon'),0,'a reminder is never claimed twice');
update public.visits set remind_soon_at=null where id='00000000-0000-4000-8000-000000000031';
update public.clients set reminders_off=true where id='00000000-0000-4000-8000-000000000021';
select is((select count(*)::integer from public.claim_visit_messages(5)),0,'a client who opted out gets no reminders');
update public.clients set reminders_off=false where id='00000000-0000-4000-8000-000000000021';
update public.organization_integrations set connection_status='reauthorization_required' where organization_id=pg_temp.org('owner_a') and provider='google_gmail';
select is((select count(*)::integer from public.claim_visit_messages(5)),0,'without a working mailbox reminders wait for the owner');
update public.organization_integrations set connection_status='connected' where organization_id=pg_temp.org('owner_a') and provider='google_gmail';
-- opinia tylko za zgodą
insert into public.business_profiles(organization_id,business_name,google_review_url) values(pg_temp.org('owner_a'),'Salon','https://g.page/r/test')
on conflict (organization_id) do update set business_name='Salon',google_review_url='https://g.page/r/test';
update public.booking_settings set remind_soon=false,ask_review=true where organization_id=pg_temp.org('owner_a');
insert into public.visits(id,organization_id,client_id,title,starts_at,ends_at,status) values('00000000-0000-4000-8000-000000000032',pg_temp.org('owner_a'),'00000000-0000-4000-8000-000000000021','Strzyżenie',now()-interval '5 hours',now()-interval '4 hours','done');
select is((select count(*)::integer from public.claim_visit_messages(5) m where m->>'type'='review'),0,'no review request without consent');
update public.clients set marketing_consent_at=now() where id='00000000-0000-4000-8000-000000000021';
select is((select count(*)::integer from public.claim_visit_messages(5) m where m->>'type'='review'),
  case when extract(hour from now() at time zone 'Europe/Warsaw') between 9 and 19 then 1 else 0 end,'with consent one review request goes out in the daytime');
select is((public.visits_summary(pg_temp.org('owner_a'),now()-interval '30 days',now()+interval '30 days')->>'total')::integer,2,'the summary counts visits of the period');
select is((select sum((h->>0)::integer)::text||'/'||(s->>'online') from (select public.visits_summary(pg_temp.org('owner_a'),now()-interval '30 days',now()+interval '30 days') as s) q, jsonb_array_elements(s->'online_hours') h group by s),
  (select count(*)::text||'/'||count(*)::text from public.visits where organization_id=pg_temp.org('owner_a') and source='online'),'every online booking is on the 24 hour chart');
select is((public.assistant_work(pg_temp.org('owner_a'),now()-interval '30 days',now()+interval '30 days')->>'booked_online')::integer,(select count(*)::integer from public.visits where organization_id=pg_temp.org('owner_a') and source='online'),'the time saved counter knows the online bookings');
select is((select visits_count from public.clients_overview where id='00000000-0000-4000-8000-000000000021'),1,'the client list knows how many visits took place');
select is((select m->'business'->>'name' from (select public.get_visit_message('00000000-0000-4000-8000-000000000031','confirm') m) q),'Salon','message data carries the company name');
reset role;

-- ------------------------------------------------------------ cały kalendarz wiadomości z udawanym zegarem
create function public.test_clock() returns timestamptz language sql stable as $$ select current_setting('test.now')::timestamptz $$;
do $do$ begin execute replace(pg_get_functiondef('public.claim_visit_messages(integer)'::regprocedure),'now()','public.test_clock()'); end $do$;
create function pg_temp.claimed_at(clock text) returns text language plpgsql as $$
begin
  perform set_config('test.now',(clock::timestamp at time zone 'Europe/Warsaw')::text,true);
  return coalesce((select string_agg(m->>'type',',') from public.claim_visit_messages(6) m),'-');
end $$;
-- W dzień prośba o opinię wyszła już wyżej naprawdę; bez czyszczenia blokowałaby przez pół roku tę z udawanego marca.
update public.visits set status='cancelled',review_at=null,recall_at=null where organization_id=pg_temp.org('owner_a');
update public.booking_settings set remind_day=true,remind_day_hour=17,remind_soon=true,remind_soon_min=120,brief=true,brief_hour=7,ask_review=true,recall=true where organization_id=pg_temp.org('owner_a');
update public.booking_services set recall_days=30 where id='00000000-0000-4000-8000-000000000011';
insert into public.visits(organization_id,client_id,service_id,title,starts_at,ends_at,created_at)
select pg_temp.org('owner_a'),'00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000011','Strzyżenie',
  ('2027-03-10 '||h)::timestamp at time zone 'Europe/Warsaw',('2027-03-10 '||h)::timestamp at time zone 'Europe/Warsaw'+interval '1 hour','2027-03-01 12:00+01' from unnest(array['10:00','12:00']) h;
select is(pg_temp.claimed_at('2027-03-09 16:59'),'-','nothing goes out before the chosen hour');
select is(pg_temp.claimed_at('2027-03-09 17:00'),'remind_day,remind_day','the day before, both visits are reminded at 17:00');
select is(pg_temp.claimed_at('2027-03-10 06:59')||pg_temp.claimed_at('2027-03-10 07:00'),'-brief','the owner gets one plan of the day in the morning');
update public.clients set details='{"kolor":"7.1"}' where id='00000000-0000-4000-8000-000000000021';
update public.booking_settings set brief_sent_on=null where organization_id=pg_temp.org('owner_a');
select set_config('test.now',('2027-03-10 07:01'::timestamp at time zone 'Europe/Warsaw')::text,true);
select is((select (m->'visits'->0->'details'->>'kolor')||' '||(m->>'trade') from public.claim_visit_messages(6) m),'7.1 fryzjer','the plan of the day carries the facts from the client card');
select is(pg_temp.claimed_at('2027-03-10 08:00')||' '||pg_temp.claimed_at('2027-03-10 08:01')||' '||pg_temp.claimed_at('2027-03-10 10:00'),'remind_soon - remind_soon','two hours before each visit, once');
select is(pg_temp.claimed_at('2027-03-10 23:30'),'-','the night stays quiet');
select is(pg_temp.claimed_at('2027-03-11 09:00'),'brief,review','two visits on one day mean one review request');
select is(pg_temp.claimed_at('2027-03-11 09:01')||pg_temp.claimed_at('2027-03-13 09:01'),'-brief','the review request is not repeated');
select is(pg_temp.claimed_at('2027-04-10 11:00'),'recall','after a month the client gets one invitation');
select is(pg_temp.claimed_at('2027-04-10 11:01')||pg_temp.claimed_at('2027-04-12 11:01'),'--','the invitation is not repeated');

-- ------------------------------------------------------------ dzień na ekranie Start i uprawnienia jednym zapytaniem
select pg_temp.act_as('owner_a');
set local role authenticated;
select is((select (d->'settings'->>'trade')||'|'||jsonb_array_length(d->'visits')||'|'||(d->'visits'->0->>'who') from public.day_overview(pg_temp.org('owner_a'),'2027-03-10') d),'fryzjer|2|Anna Nowak','the owner sees the visits of the day');
select is(public.my_feature_access(pg_temp.org('owner_a'),array['google_calendar','nieznana']),'{"google_calendar":true,"nieznana":false}'::jsonb,'the owner can use what the plan includes');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select coalesce(d->'settings','null'::jsonb)::text||jsonb_array_length(d->'visits')||jsonb_array_length(d->'matters')||jsonb_array_length(d->'work')||(d->>'mailbox') from public.day_overview(pg_temp.org('owner_a'),'2027-03-10') d),'null000false','another company sees nothing of that day');
select throws_ok(format('select public.my_feature_access(%L,array[%L])',pg_temp.org('owner_a'),'google_calendar'),null,'Active organization membership required','somebody from another company cannot even ask');
reset role;

-- ------------------------------------------------------------ logo firmy
create function pg_temp.set_logo(company text, folder text) returns integer language plpgsql as $$
declare n integer; begin
  update public.business_profiles set logo_path=pg_temp.org(folder)::text||'/logo-00000000-0000-4000-8000-0000000000aa.jpg' where organization_id=pg_temp.org(company);
  get diagnostics n = row_count; return n; end $$;
select pg_temp.act_as('owner_a');
set local role authenticated;
select is(pg_temp.set_logo('owner_a','owner_a'),1,'an owner can set the company logo');
select is(pg_temp.insert_state($$select pg_temp.set_logo('owner_a','owner_b')$$),'23514','a logo cannot point to a file of another company');
select is(pg_temp.insert_state(format('update public.business_profiles set logo_path=%L where organization_id=%L',pg_temp.org('owner_a')||'/cennik.pdf',pg_temp.org('owner_a'))),'23514','only a file saved as a logo can be shown publicly');
reset role;
select pg_temp.act_as('member_a');
set local role authenticated;
select is(pg_temp.set_logo('owner_a','owner_a'),0,'a member cannot change the logo');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is(pg_temp.set_logo('owner_a','owner_a'),0,'another company cannot change the logo');
reset role;

-- ------------------------------------------------------------ kolejka: żadnej wiadomości o terminie, którego już nie ma
insert into public.visits(id,organization_id,title,starts_at,ends_at)
select ('00000000-0000-4000-8000-0000000000b'||n)::uuid,pg_temp.org('owner_a'),'Kolejka '||n,pg_temp.at_hour(20,8+n),pg_temp.at_hour(20,9+n) from generate_series(1,4) n;
insert into public.scheduled_messages(organization_id,created_by,channel,recipient,subject,body,send_at,status,kind,visit_id)
select f.organization_id,f.user_id,'gmail',m.kind||'-'||m.status||'@kolejka.test',right(v.title,1),'Do zobaczenia',now(),m.status,m.kind,v.id
from fx f,public.visits v,(values('visit','scheduled'),('visit','sent'),('notice','scheduled')) m(kind,status) where f.label='owner_a' and v.title like 'Kolejka %';
select pg_temp.act_as('owner_a');
set local role authenticated;
update public.visits set status='cancelled' where id='00000000-0000-4000-8000-0000000000b1';
update public.visits set starts_at=starts_at+interval '1 day',ends_at=ends_at+interval '1 day' where id='00000000-0000-4000-8000-0000000000b2';
delete from public.visits where id='00000000-0000-4000-8000-0000000000b3';
update public.visits set status='confirmed',note='Zadzwonić' where id='00000000-0000-4000-8000-0000000000b4';
reset role;
select is((select string_agg(subject,',' order by subject) from public.scheduled_messages where recipient='visit-scheduled@kolejka.test'),'4','a cancelled, moved or deleted visit leaves no unsent message to the client');
select is((select count(*)::integer from public.scheduled_messages where recipient in ('visit-sent@kolejka.test','notice-scheduled@kolejka.test')),8,'sent messages and notices to the owner stay');

-- ------------------------------------------------------------ usunięcie klienta i wygasły plan
update public.organization_feature_entitlements set ends_at=now()-interval '1 minute' where organization_id=pg_temp.org('owner_a') and feature_key='google_calendar';
update public.visits set client_note='proszę dzwonić',address='ul. Testowa 1',contact_name='Anna' where id='00000000-0000-4000-8000-000000000031';
insert into public.scheduled_messages(organization_id,created_by,channel,recipient,subject,body,send_at,status,kind,visit_id)
select organization_id,user_id,'gmail','anna@test.invalid','Przypomnienie','Do zobaczenia',now(),'sent','visit','00000000-0000-4000-8000-000000000031' from fx where label='owner_a';
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select count(*)::integer from public.clients_overview)+(public.visits_summary(pg_temp.org('owner_a'),now()-interval '30 days',now()+interval '30 days')->>'total')::integer,0,'another company sees nothing in the overviews');
select is((select sum(value::integer)::integer from jsonb_each_text(public.assistant_work(pg_temp.org('owner_a'),now()-interval '60 days',now()+interval '60 days'))),0,'another company cannot count the work of this one');
reset role;
select pg_temp.act_as('owner_a');
set local role authenticated;
select throws_ok(format('insert into public.clients(organization_id,name) values(%L,%L)',pg_temp.org('owner_a'),'Po planie'),'42501',null,'after the plan ends nothing can be added');
select is(public.my_feature_access(pg_temp.org('owner_a'),array['google_calendar']),'{"google_calendar":false}'::jsonb,'after the plan ends the access is gone');
select is(pg_temp.delete_clients('00000000-0000-4000-8000-000000000021'),1,'after the plan ends the owner can still delete personal data');
select is((select coalesce(client_id::text,'-')||'|'||client_note||'|'||address||'|'||coalesce(contact_name,'-') from public.visits where id='00000000-0000-4000-8000-000000000031'),'-|||-','deleting a client removes personal data from visits');
reset role;
select is((select count(*)::integer from public.scheduled_messages where recipient='anna@test.invalid'),0,'messages sent to a deleted client are removed with the client');

select * from finish();
rollback;
