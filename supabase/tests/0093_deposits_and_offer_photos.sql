begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid()),('owner_c',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','deposits-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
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

-- Kod błędu, z jakim baza odrzuciła zapis.
create function pg_temp.insert_state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;

-- Ile wierszy zmieniło polecenie wykonane w imieniu bieżącej roli.
create function pg_temp.affected(statement text) returns integer language plpgsql as $$
declare n integer; begin execute statement; get diagnostics n = row_count; return n; end $$;

create function pg_temp.today() returns date language sql as $$ select (now() at time zone 'Europe/Warsaw')::date $$;

select plan(62);

-- ------------------------------------------------------------ uprawnienia
select is((select count(*)::integer from pg_class where relname='booking_photos' and relrowsecurity and relforcerowsecurity),1,'RLS is enabled and forced on offer photos');
select ok(not has_table_privilege('anon','public.booking_photos','select') and not has_table_privilege('anon','public.booking_settings','select'),'nobody without an account can read photos or payment details');
select ok(has_column_privilege('authenticated','public.booking_photos','position','update') and not has_column_privilege('authenticated','public.booking_photos','organization_id','update') and not has_column_privilege('authenticated','public.booking_photos','id','update'),'only the order of a photo can be changed');
select ok(not has_function_privilege('authenticated','asystent_private.visit_message(public.visits,text)','execute') and not has_function_privilege('authenticated','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('anon','public.claim_visit_messages(integer)','execute'),'replaced functions kept their grants');

-- ------------------------------------------------------------ ustawienia zaliczki
select pg_temp.act_as('owner_a');
set local role authenticated;
insert into public.booking_settings(organization_id,trade,mode) values(pg_temp.org('owner_a'),'noclegi','stays');
create function pg_temp.set_deposit(change text) returns text language sql as $$ select pg_temp.insert_state(format('update public.booking_settings set %s where organization_id=%L',change,pg_temp.org('owner_a'))) $$;
select is(pg_temp.set_deposit($$deposit_mode='percent'$$),'23514','a deposit needs an account or a phone for BLIK');
select is(pg_temp.set_deposit($$pay_account='61109010140000071219812875'$$),'23514','an account number with a typo is refused');
select is(pg_temp.set_deposit($$pay_account='PL61109010140000071219812874'$$),'23514','an account number has digits only');
select is(pg_temp.set_deposit($$pay_blik='600100200'$$),'23514','a BLIK phone is stored with the country code');
select is(pg_temp.set_deposit($$deposit_mode='percent',pay_blik='+48600100200'$$),'ok','BLIK alone is enough');
select is(pg_temp.set_deposit($$deposit_mode='fixed'$$),'23514','a fixed deposit needs an amount');
select is(pg_temp.set_deposit($$deposit_mode='fixed',deposit_fixed_gr=20000,pay_account='61109010140000071219812874',pay_name='Folwark'$$),'ok','a fixed deposit with an account can be switched on');
select is(pg_temp.set_deposit($$pay_account=null,pay_blik=null$$),'23514','payment details cannot disappear while deposits are on');

-- ------------------------------------------------------------ oferta
insert into public.booking_resources(id,organization_id,kind,name,price_gr,capacity,position) values('00000000-0000-4000-9000-000000000001',pg_temp.org('owner_a'),'room','Pokój Maki',25000,2,1),('00000000-0000-4000-9000-000000000002',pg_temp.org('owner_a'),'room','Domek',50000,6,2);
insert into public.booking_services(id,organization_id,name) values('00000000-0000-4000-9000-000000000011',pg_temp.org('owner_a'),'Sesja');
select is(pg_temp.insert_state($$update public.booking_resources set description=repeat('a',1200),features=array['Wi-Fi','Kominek'],deposit_gr=0 where id='00000000-0000-4000-9000-000000000001'$$),'ok','a long description, features and an own deposit fit');
select is(pg_temp.insert_state($$update public.booking_resources set description=repeat('a',1201) where id='00000000-0000-4000-9000-000000000001'$$),'23514','a description has a limit');
select is(pg_temp.insert_state($$update public.booking_services set features=array_fill('x'::text,array[31]) where id='00000000-0000-4000-9000-000000000011'$$),'23514','an offer item has at most thirty features');

-- ------------------------------------------------------------ zdjęcia oferty
create function pg_temp.add_photo(photo uuid, company text, resource uuid, service uuid default null) returns text language sql as $$
  select pg_temp.insert_state(format('insert into public.booking_photos(id,organization_id,resource_id,service_id,width,height) values(%L,%L,%L,%L,1600,1067)',photo,pg_temp.org(company),resource,service)) $$;
select is(pg_temp.add_photo('00000000-0000-4000-9000-0000000000a1','owner_a','00000000-0000-4000-9000-000000000001')||pg_temp.add_photo('00000000-0000-4000-9000-0000000000a2','owner_a',null,'00000000-0000-4000-9000-000000000011'),'okok','an owner can add photos to a room and to a service');
select is(pg_temp.add_photo('00000000-0000-4000-9000-0000000000a3','owner_a','00000000-0000-4000-9000-000000000001','00000000-0000-4000-9000-000000000011')||pg_temp.add_photo('00000000-0000-4000-9000-0000000000a3','owner_a',null),'2351423514','a photo belongs to exactly one offer item');
select is(pg_temp.insert_state($$update public.booking_photos set position=3 where id='00000000-0000-4000-9000-0000000000a1'$$),'ok','the owner can change the order');
select is(pg_temp.insert_state($$update public.booking_photos set resource_id='00000000-0000-4000-9000-000000000002' where id='00000000-0000-4000-9000-0000000000a1'$$),'42501','a photo cannot be moved to another item');
reset role;
select pg_temp.act_as('member_a');
set local role authenticated;
select is((select count(*)::integer from public.booking_photos),2,'a member can see the photos');
select is(pg_temp.add_photo('00000000-0000-4000-9000-0000000000a4','owner_a','00000000-0000-4000-9000-000000000001'),'42501','a member cannot add photos');
select is(pg_temp.affected('delete from public.booking_photos')+pg_temp.affected('update public.booking_photos set position=9'),0,'a member cannot delete or reorder photos');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select count(*)::integer from public.booking_photos),0,'another company sees no photos');
select is(pg_temp.add_photo('00000000-0000-4000-9000-0000000000a4','owner_b','00000000-0000-4000-9000-000000000001'),'23503','a photo cannot be attached to an offer of another company');
insert into public.booking_resources(id,organization_id,kind,name) values('00000000-0000-4000-9000-000000000003',pg_temp.org('owner_b'),'room','Obcy pokój');
select is(pg_temp.add_photo('00000000-0000-4000-9000-0000000000a1','owner_b','00000000-0000-4000-9000-000000000003'),'23505','another company cannot take over the public address of a photo');
reset role;
select pg_temp.act_as('owner_c');
set local role authenticated;
select is(pg_temp.add_photo('00000000-0000-4000-9000-0000000000a5','owner_c','00000000-0000-4000-9000-000000000001'),'42501','without the plan no photos can be added');
reset role;
delete from public.booking_services where id='00000000-0000-4000-9000-000000000011';
select is((select count(*)::integer from public.booking_photos where organization_id=pg_temp.org('owner_a')),1,'removing an offer item removes its photos');
-- logo: ta sama nazwa pliku w folderze innej firmy przejęłaby publiczny adres
update public.business_profiles set logo_path=organization_id||'/logo-00000000-0000-4000-9000-0000000000bb.jpg' where organization_id=pg_temp.org('owner_a');
select is(pg_temp.insert_state(format($$update public.business_profiles set logo_path=organization_id||'/logo-00000000-0000-4000-9000-0000000000bb.jpg' where organization_id=%L$$,pg_temp.org('owner_b'))),'23505','another company cannot take over the public address of a logo');

-- ------------------------------------------------------------ rezerwacja z zaliczką
select pg_temp.act_as_server();
set local role service_role;
update public.booking_settings set slug='folwark-testowy',online_enabled=true,horizon_days=365 where organization_id=pg_temp.org('owner_a');
create function pg_temp.book(days integer, who text, extra jsonb default '{}') returns jsonb language sql as $$
  select public.book_visit_online(pg_temp.org('owner_a'), jsonb_build_object('kind','stay','starts_at',pg_temp.at_hour(days,15),'ends_at',pg_temp.at_hour(days+2,11),'name',who,'phone','+48601'||lpad(days::text,6,'0'),
    'price_gr',50000,'candidates',jsonb_build_array('00000000-0000-4000-9000-000000000001')) || extra) $$;
create function pg_temp.deposit_of(who text) returns text language sql as $$
  select concat_ws('|',v.status,coalesce(v.deposit_gr::text,'-'),coalesce(v.deposit_kind,'-'),case when v.deposit_asked_at is null then 'nie' else 'tak' end,coalesce((v.deposit_due_on-pg_temp.today())::text,'-'))
  from public.visits v join public.clients c on c.id=v.client_id where v.organization_id=pg_temp.org('owner_a') and c.name=who $$;
select is(pg_temp.book(10,'Bez terminu wpłaty','{"deposit_gr":15000}')->>'code','invalid','a deposit without a due date is refused');
select is((select (r->>'status')||'|'||(r->>'deposit') from pg_temp.book(10,'Ewa Zaliczka',jsonb_build_object('deposit_gr',15000,'deposit_due_on',pg_temp.today()+3)) r),'pending|true','a booking with a deposit waits for the money');
select is(pg_temp.deposit_of('Ewa Zaliczka'),'pending|15000|zaliczka|tak|3','amount, kind and due date are saved with the booking');
select is(pg_temp.book(11,'Ktoś szybszy',jsonb_build_object('deposit_gr',15000,'deposit_due_on',pg_temp.today()+3))->>'code','slot_taken','a booking waiting for the money already holds the room');
select is((select (r->>'status')||'|'||(r->>'deposit') from pg_temp.book(20,'Bez zaliczki') r),'booked|false','an item without a deposit is booked at once');
update public.booking_settings set auto_confirm=false,deposit_kind='zadatek' where organization_id=pg_temp.org('owner_a');
select is(pg_temp.book(30,'Adam Prosi','{"deposit_gr":15000}')->>'deposit','false','with manual approval nobody is asked for money yet');
select is(pg_temp.deposit_of('Adam Prosi'),'pending|15000|zadatek|nie|-','the amount waits for the approval');
select is(pg_temp.deposit_of('Ewa Zaliczka'),'pending|15000|zaliczka|tak|3','a later change of settings does not change an agreed deposit');
update public.booking_settings set auto_confirm=true,deposit_kind='zaliczka',deposit_mode='none' where organization_id=pg_temp.org('owner_a');
select is((select r->>'status' from pg_temp.book(40,'Po wyłączeniu',jsonb_build_object('deposit_gr',15000,'deposit_due_on',pg_temp.today()+3)) r)||' '||pg_temp.deposit_of('Po wyłączeniu'),'booked booked|-|-|nie|-','with deposits off nobody pays one');
update public.booking_settings set deposit_mode='percent' where organization_id=pg_temp.org('owner_a');
select is(public.move_visit_online((select v.id from public.visits v join public.clients c on c.id=v.client_id where c.name='Ewa Zaliczka'),pg_temp.at_hour(2,15),pg_temp.at_hour(4,11),array['00000000-0000-4000-9000-000000000001']::uuid[])->>'status','pending','a moved booking still waits for the money');
select is(pg_temp.deposit_of('Ewa Zaliczka'),'pending|15000|zaliczka|tak|1','after a move the money is due the day before the new date');
select is((select (m->'pay'->>'account')||'|'||(m->'pay'->>'name')||'|'||(m->'deposit'->>'gr') from (select public.get_visit_message(v.id,'deposit') m from public.visits v join public.clients c on c.id=v.client_id where c.name='Ewa Zaliczka') q),'61109010140000071219812874|Folwark|15000','the message carries the payment details');
select is((select coalesce(m->>'pay','brak')||'|'||coalesce(m->>'deposit','brak') from (select public.get_visit_message(v.id,'confirm') m from public.visits v join public.clients c on c.id=v.client_id where c.name='Bez zaliczki') q),'brak|brak','other messages never carry payment details');
reset role;
select is(pg_temp.insert_state(format('insert into public.visits(organization_id,title,starts_at,ends_at,deposit_paid_at) values(%L,%L,now(),now()+interval %L,now())',pg_temp.org('owner_a'),'x','1 hour')),'23514','a payment without a deposit makes no sense');

-- ------------------------------------------------------------ dni, w które banki księgują przelewy
select is((select string_agg(to_char(d,'DD.MM'),' ' order by d) from unnest(array['2026-12-23','2026-12-24','2026-12-25','2026-12-26','2026-12-27','2026-12-28','2027-01-01','2027-01-06','2027-03-29','2027-05-03','2027-05-27','2027-05-28','2027-11-11']::date[]) d where asystent_private.is_bank_day(d)),'23.12 28.12 28.05','weekends and Polish holidays are not banking days');
select is((select string_agg(e::text,' ' order by e) from (values('2026-04-06'::date),('2028-04-17'),('2030-04-22'),('2038-04-26')) t(e) where not asystent_private.is_bank_day(e)),'2026-04-06 2028-04-17 2030-04-22 2038-04-26','Easter Monday is found in every year');

-- ------------------------------------------------------------ przypomnienia o wpłacie z udawanym zegarem (marzec 2027: 15 to poniedziałek)
create function public.test_clock() returns timestamptz language sql stable as $$ select current_setting('test.now')::timestamptz $$;
do $do$ begin execute replace(pg_get_functiondef('public.claim_visit_messages(integer)'::regprocedure),'now()','public.test_clock()'); end $do$;
create function pg_temp.claimed_at(clock text) returns text language plpgsql as $$
begin
  perform set_config('test.now',(clock::timestamp at time zone 'Europe/Warsaw')::text,true);
  return coalesce((select string_agg((m->>'type')||':'||coalesce(m->'visit'->>'title',''),',') from public.claim_visit_messages(6) m),'-');
end $$;
delete from public.visits where organization_id=pg_temp.org('owner_a');
insert into public.organization_integrations(organization_id,provider,connection_status) values(pg_temp.org('owner_a'),'google_gmail','connected');
update public.booking_settings set remind_day=true,remind_day_hour=17,notify_email='wlasciciel@test.invalid' where organization_id=pg_temp.org('owner_a');
insert into public.clients(id,organization_id,name,email) values('00000000-0000-4000-9000-000000000021',pg_temp.org('owner_a'),'Gość','gosc@test.invalid');
create function pg_temp.wait_for(title text, due date, arrival date default '2027-04-20') returns void language sql as $$
  insert into public.visits(organization_id,kind,status,client_id,title,starts_at,ends_at,price_gr,deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on,created_at)
  values(pg_temp.org('owner_a'),'stay','pending','00000000-0000-4000-9000-000000000021',title,(arrival+time '15:00') at time zone 'Europe/Warsaw',(arrival+2+time '11:00') at time zone 'Europe/Warsaw',50000,15000,'zaliczka',(due-3+time '12:00') at time zone 'Europe/Warsaw',due,(due-3+time '12:00') at time zone 'Europe/Warsaw') $$;
select pg_temp.wait_for('A','2027-03-12');
select is(pg_temp.claimed_at('2027-03-10 12:00')||pg_temp.claimed_at('2027-03-11 09:59')||pg_temp.claimed_at('2027-03-11 10:00')||pg_temp.claimed_at('2027-03-11 10:01')||pg_temp.claimed_at('2027-03-12 11:00'),'--deposit_remind:A--','one reminder, the day before the money is due');
select is(pg_temp.claimed_at('2027-03-13 12:00')||pg_temp.claimed_at('2027-03-15 09:00')||pg_temp.claimed_at('2027-03-15 10:00')||pg_temp.claimed_at('2027-03-15 10:01'),'--deposit_late:A-','a transfer from Friday has time until Monday, then the owner is told once');
select is((select status||'|'||coalesce(cancelled_by,'-') from public.visits where title='A'),'pending|-','without the switch the date is never released');
update public.visits set status='booked',deposit_paid_at=now() where title='A';
select pg_temp.wait_for('B','2027-03-18','2027-03-19');
update public.visits set deposit_sent_at='2027-03-16 12:00+01' where title='B';
select is(pg_temp.claimed_at('2027-03-17 10:00')||pg_temp.claimed_at('2027-03-19 10:00'),'-deposit_late:B','after a reported transfer only the owner hears about a missing payment');
update public.booking_settings set deposit_release=true where organization_id=pg_temp.org('owner_a');
delete from public.visits where title='B';
select pg_temp.wait_for('C','2027-03-25'); select pg_temp.wait_for('D','2027-03-25'); update public.visits set deposit_sent_at='2027-03-24 12:00+01',deposit_remind_at='2027-03-24 10:00+01' where title='D'; update public.visits set deposit_remind_at='2027-03-24 10:00+01' where title='C';
insert into public.scheduled_messages(organization_id,created_by,channel,recipient,subject,body,send_at,status,kind,visit_id) select v.organization_id,f.user_id,'gmail','gosc@test.invalid','Zaliczka','Dane do wpłaty',now(),'scheduled','visit',v.id from public.visits v,fx f where v.title in ('C','D') and f.label='owner_a';
select is(pg_temp.claimed_at('2027-03-26 11:59')||pg_temp.claimed_at('2027-03-26 12:00'),'deposit_late:Dreleased:C','an unpaid date is released at noon of the next banking day');
select is((select status||'|'||cancelled_by||'|'||attention from public.visits where title='C')||' '||(select status from public.visits where title='D'),'cancelled|deadline|cancelled pending','a reported transfer keeps the date');
select is((select string_agg(v.title,',') from public.scheduled_messages m join public.visits v on v.id=m.visit_id where m.recipient='gosc@test.invalid'),'D','a released booking leaves no unsent request for money');
update public.visits set deposit_paid_at=now(),status='booked' where title='D';
select is((select count(*)::integer from public.scheduled_messages where recipient='gosc@test.invalid'),0,'after the payment no request for money goes out');
insert into public.scheduled_messages(organization_id,created_by,channel,recipient,subject,body,send_at,status,kind,visit_id) select v.organization_id,f.user_id,'gmail','gosc@test.invalid','Zaliczka dotarła','Dziękujemy',now(),'scheduled','visit',v.id from public.visits v,fx f where v.title='D' and f.label='owner_a';
update public.visits set deposit_paid_at=null,status='pending' where title='D';
select is((select count(*)::integer from public.scheduled_messages where recipient='gosc@test.invalid'),0,'a payment marked by mistake and undone sends no thank you');
delete from public.visits where organization_id=pg_temp.org('owner_a');
select pg_temp.wait_for('E','2027-03-27');
select is(pg_temp.claimed_at('2027-03-28 12:00')||pg_temp.claimed_at('2027-03-29 12:00')||pg_temp.claimed_at('2027-03-30 12:00'),'--released:E','at Easter the date waits until the banks work again');
select pg_temp.wait_for('F','2027-04-19','2027-04-20');
select is(pg_temp.claimed_at('2027-04-19 17:00'),'deposit_remind:F','an unpaid booking gets a payment reminder instead of a visit reminder');
update public.clients set reminders_off=true where id='00000000-0000-4000-9000-000000000021';
update public.visits set deposit_remind_at=null where title='F';
select is(pg_temp.claimed_at('2027-04-19 17:01'),'-','a client who opted out gets no reminders');

-- ------------------------------------------------------------ ekran Start
update public.visits set status='cancelled',cancelled_by='client',cancelled_at='2027-04-10 12:00+02',deposit_paid_at='2027-04-09 12:00+02' where title='F';
insert into public.visits(organization_id,kind,status,title,starts_at,ends_at,price_gr,deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on,deposit_paid_at) values(pg_temp.org('owner_a'),'stay','booked','G','2027-05-10 15:00+02','2027-05-12 11:00+02',50000,15000,'zaliczka','2027-05-01 12:00+02','2027-05-04','2027-05-03 12:00+02');
select pg_temp.act_as('owner_a');
set local role authenticated;
select is((select (d->'matters'->0->>'title')||'|'||coalesce(d->'matters'->0->>'cancelledBy','nobody')||'|'||(d->'matters'->0->'deposit'->>'gr')||'|'||jsonb_array_length(d->'matters') from public.day_overview(pg_temp.org('owner_a'),'2027-05-10') d),'F|client|15000|1','a paid deposit of a cancelled booking waits to be settled, with who cancelled it');
select is((select (d->'visits'->0->>'title')||'|'||((d->'visits'->0->'deposit'->>'paidAt') is not null) from public.day_overview(pg_temp.org('owner_a'),'2027-05-10') d),'G|true','the day shows that the deposit has arrived');
select is(pg_temp.affected($$update public.visits set deposit_settled_at=now(),deposit_kept=false where title='F'$$),1,'the owner can settle the deposit');
select is((select jsonb_array_length(d->'matters') from public.day_overview(pg_temp.org('owner_a'),'2027-05-10') d),0,'a settled deposit disappears from Start');
reset role;
select pg_temp.wait_for('H','2027-05-20','2027-06-01'); select pg_temp.wait_for('I','2027-05-09','2027-06-02'); select pg_temp.wait_for('J','2027-05-20','2027-06-03'); update public.visits set deposit_sent_at='2027-05-10 09:00+02' where title='J';
select pg_temp.act_as('owner_a');
set local role authenticated;
select is((select string_agg(m->>'title',',' order by m->>'title') from public.day_overview(pg_temp.org('owner_a'),'2027-05-10') d, jsonb_array_elements(d->'matters') m),'I,J','a client who still has time to pay is not a matter for the owner');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select jsonb_array_length(d->'visits')+jsonb_array_length(d->'matters') from public.day_overview(pg_temp.org('owner_a'),'2027-05-10') d),0,'another company sees none of it');
reset role;

select * from finish();
rollback;
