begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid()),('owner_c',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','rooms-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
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

create function pg_temp.rid(n integer) returns uuid language sql as $$ select ('00000000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid $$;

select plan(50);

-- ------------------------------------------------------------ uprawnienia
select ok(not has_function_privilege('anon','public.save_room_units(uuid,uuid,jsonb)','execute') and has_function_privilege('authenticated','public.save_room_units(uuid,uuid,jsonb)','execute'),'only a signed-in person can save room numbers');
select ok(not (select prosecdef from pg_proc where oid='public.save_room_units(uuid,uuid,jsonb)'::regprocedure),'room numbers are saved with the rights of the person');
select ok(not has_function_privilege('anon','asystent_private.hand_over_room_photos(uuid,uuid,uuid)','execute') and not has_column_privilege('authenticated','public.booking_photos','resource_id','update'),'photos still cannot be moved directly');
select ok(not has_function_privilege('authenticated','asystent_private.visit_message(public.visits,text)','execute') and not has_function_privilege('authenticated','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('anon','public.claim_visit_messages(integer)','execute') and not has_function_privilege('anon','public.day_overview(uuid,date)','execute'),'replaced functions kept their grants');

-- ------------------------------------------------------------ takie same pokoje
select pg_temp.act_as('owner_a');
set local role authenticated;
insert into public.booking_settings(organization_id,trade,mode) values(pg_temp.org('owner_a'),'noclegi','stays');
select is((select ask_arrival::text||'|'||arrival_until||'|'||arrival_phone from public.booking_settings where organization_id=pg_temp.org('owner_a')),'false|21:00:00|','both options are off until the owner turns them on');
insert into public.booking_resources(id,organization_id,kind,name,description,price_gr,capacity,position,features) values
  (pg_temp.rid(1),pg_temp.org('owner_a'),'room','Pokój dwuosobowy','Widok na staw',25000,2,1,array['Wi-Fi']),
  (pg_temp.rid(2),pg_temp.org('owner_a'),'room','Pokój 4','stary opis',19000,3,2,'{}'),
  (pg_temp.rid(3),pg_temp.org('owner_a'),'room','Domek','',50000,6,3,'{}'),
  (pg_temp.rid(4),pg_temp.org('owner_a'),'person','Ania','',null,1,4,'{}');
insert into public.booking_photos(id,organization_id,resource_id,position,width,height) values(pg_temp.rid(901),pg_temp.org('owner_a'),pg_temp.rid(1),0,1600,1067),(pg_temp.rid(902),pg_temp.org('owner_a'),pg_temp.rid(2),0,1600,1067);
create function pg_temp.save(room integer, units text) returns jsonb language sql as $$ select public.save_room_units(pg_temp.org('owner_a'),pg_temp.rid(room),units::jsonb) $$;
-- Karta: główny pokój, a po nim numery pozostałych.
create function pg_temp.card(room uuid) returns text language sql as $$
  select string_agg(r.room_number||case when r.twin_of is null then '*' else '' end,' ' order by r.room_number) from public.booking_resources r where r.organization_id=pg_temp.org('owner_a') and (r.id=room or r.twin_of=room) $$;

select is(pg_temp.save(1,format('[{"id":"%s","number":"3"},{"id":"%s","number":"4"},{"number":" 5 "}]',pg_temp.rid(1),pg_temp.rid(2)))->>'ok','true','a room can join and a new number can be added');
select is(pg_temp.card(pg_temp.rid(1)),'3* 4 5','one card holds three real rooms');
select is((select string_agg(distinct concat_ws('|',name,description,price_gr,capacity,position,array_to_string(features,',')),' / ') from public.booking_resources where id=pg_temp.rid(1) or twin_of=pg_temp.rid(1)),'Pokój dwuosobowy|Widok na staw|25000|2|1|Wi-Fi','every room of the card has the same name, price and description');
update public.booking_resources set price_gr=27000,name='Pokój nad stawem',online=false where id=pg_temp.rid(1);
select is((select string_agg(distinct concat_ws('|',name,price_gr,online::text),' / ') from public.booking_resources where id=pg_temp.rid(1) or twin_of=pg_temp.rid(1)),'Pokój nad stawem|27000|false','a change of the card reaches all its rooms');
update public.booking_resources set price_gr=1,name='Podmiana' where twin_of=pg_temp.rid(1);
select is((select count(*)::integer from public.booking_resources where name='Podmiana'),0,'one of identical rooms cannot get its own price');
update public.booking_resources set price_gr=25000,name='Pokój dwuosobowy',online=true where id=pg_temp.rid(1);

select is(pg_temp.save(1,format('[{"id":"%s","number":"3"},{"number":"3"}]',pg_temp.rid(1)))->>'code','repeated','a number appears once');
select is(pg_temp.save(1,format('[{"id":"%s","number":"3a"},{"number":"3A"}]',pg_temp.rid(1)))->>'code','repeated','letters do not make a number different');
select is(pg_temp.save(1,format('[{"id":"%s","number":" "}]',pg_temp.rid(1)))->>'code','invalid','a room needs a number');
select is(pg_temp.save(1,format('[{"id":"%s","number":"1234567890123"}]',pg_temp.rid(1)))->>'code','invalid','a number has a limit');
select is(pg_temp.save(1,format('[{"id":"%s","number":"3"},{"id":"%s","number":"9"}]',pg_temp.rid(1),pg_temp.rid(4)))->>'code','changed','a person is not a room');
select is(pg_temp.save(1,format('[{"id":"%s","number":"3"},{"id":"%s","number":"9"}]',pg_temp.rid(1),pg_temp.rid(77)))->>'code','changed','an unknown room cannot join');
select is(pg_temp.save(3,format('[{"id":"%s","number":"1"},{"id":"%s","number":"2"}]',pg_temp.rid(3),pg_temp.rid(1)))->>'code','changed','a card with several rooms cannot join another card');
select is(pg_temp.save(2,format('[{"id":"%s","number":"4"}]',pg_temp.rid(2)))->>'code','missing','numbers are saved on the card, not on one of its rooms');
select is(pg_temp.insert_state(format('update public.booking_resources set twin_of=%L where id=%L',pg_temp.rid(2),pg_temp.rid(3))),'23514','cards do not form chains');
select is(pg_temp.insert_state(format('update public.booking_resources set twin_of=%L where id=%L',pg_temp.rid(3),pg_temp.rid(3))),'23514','a room is not its own twin');
select is(pg_temp.insert_state(format('update public.booking_resources set twin_of=%L where id=%L',pg_temp.rid(3),pg_temp.rid(1))),'23514','a main room with twins cannot become a twin');
select is(pg_temp.card(pg_temp.rid(1)),'3* 4 5','refused changes leave the card alone');
reset role;

-- ------------------------------------------------------------ obca firma i pracownik
select pg_temp.act_as('owner_b');
set local role authenticated;
insert into public.booking_resources(id,organization_id,kind,name) values(pg_temp.rid(50),pg_temp.org('owner_b'),'room','Obcy pokój');
select is(pg_temp.insert_state(format('select public.save_room_units(%L,%L,%L)',pg_temp.org('owner_a'),pg_temp.rid(1),'[]')),'42501','another company cannot change room numbers');
select is(public.save_room_units(pg_temp.org('owner_b'),pg_temp.rid(50),format('[{"id":"%s","number":"1"},{"id":"%s","number":"2"}]',pg_temp.rid(50),pg_temp.rid(3))::jsonb)->>'code','changed','a room of another company cannot join');
select is(pg_temp.insert_state(format('update public.booking_resources set twin_of=%L where id=%L',pg_temp.rid(1),pg_temp.rid(50))),'23503','a room cannot point to another company');
select is(pg_temp.insert_state(format('select asystent_private.hand_over_room_photos(%L,%L,%L)',pg_temp.org('owner_a'),pg_temp.rid(1),pg_temp.rid(2))),'42501','another company cannot move photos');
reset role;
select pg_temp.act_as('member_a');
set local role authenticated;
select is(pg_temp.insert_state(format('select public.save_room_units(%L,%L,%L)',pg_temp.org('owner_a'),pg_temp.rid(1),'[]')),'42501','a member cannot change room numbers');
reset role;

-- ------------------------------------------------------------ rezerwacja jednej karty zajmuje kolejne pokoje
select pg_temp.act_as_server();
set local role service_role;
update public.booking_settings set slug='folwark-pokoje',online_enabled=true,horizon_days=365,ask_arrival=true,arrival_phone='+48600100200' where organization_id=pg_temp.org('owner_a');
create function pg_temp.book(who text, extra jsonb default '{}') returns jsonb language sql as $$
  select public.book_visit_online(pg_temp.org('owner_a'), jsonb_build_object('kind','stay','starts_at',pg_temp.at_hour(10,15),'ends_at',pg_temp.at_hour(12,11),'name',who,'phone','+48601'||lpad(abs(hashtext(who)%1000000)::text,6,'0'),'title','Pokój dwuosobowy',
    'price_gr',50000,'arrival','18:30','candidates',(select jsonb_agg(r.id order by r.room_number) from public.booking_resources r where r.id=pg_temp.rid(1) or r.twin_of=pg_temp.rid(1))) || extra) $$;
create function pg_temp.stay_of(who text) returns text language sql as $$
  select concat_ws('|',r.room_number,coalesce(to_char(v.arrival_time,'HH24:MI'),'-'),v.title) from public.visits v join public.clients c on c.id=v.client_id left join public.booking_resources r on r.id=v.resource_id where v.organization_id=pg_temp.org('owner_a') and c.name=who $$;
select is(pg_temp.book('Bez godziny','{"arrival":""}')->>'code','arrival_required','when the owner asks for the hour, a booking needs it');
select is(pg_temp.book('Ewa')->>'ok','true','the first guest gets a room');
select is(pg_temp.book('Adam','{"arrival":"16:00"}')->>'ok','true','the second guest too');
select is(pg_temp.book('Olga','{"arrival":"20:00"}')->>'ok','true','and the third');
select is(pg_temp.book('Piotr')->>'code','slot_taken','with all rooms taken the card is full');
select is(pg_temp.stay_of('Ewa')||' '||pg_temp.stay_of('Adam')||' '||pg_temp.stay_of('Olga'),'3|18:30|Pokój dwuosobowy 4|16:00|Pokój dwuosobowy 5|20:00|Pokój dwuosobowy','each guest has a real room number and an hour');
select is((select concat_ws('|',m->'visit'->>'roomNumber',m->'visit'->>'arrival',m->'settings'->>'askArrival',m->'settings'->>'arrivalPhone') from (select public.get_visit_message(v.id,'confirm') m from public.visits v join public.clients c on c.id=v.client_id where c.name='Ewa') q),'3|18:30|true|+48600100200','the message knows the hour, the phone and the room');
update public.booking_settings set ask_arrival=false where organization_id=pg_temp.org('owner_a');
select is(pg_temp.book('Ktoś',jsonb_build_object('arrival','','starts_at',pg_temp.at_hour(20,15),'ends_at',pg_temp.at_hour(21,11)))->>'ok','true','without the option nobody has to give the hour');
reset role;
select is(pg_temp.insert_state(format('insert into public.visits(organization_id,kind,title,starts_at,ends_at,arrival_time) values(%L,%L,%L,now(),now()+interval %L,%L)',pg_temp.org('owner_a'),'visit','x','1 hour','10:00')),'23514','only a stay has an arrival hour');
select is(pg_temp.insert_state(format('update public.booking_settings set arrival_phone=%L where organization_id=%L','600100200',pg_temp.org('owner_a'))),'23514','the arrival phone has the country code');

-- ------------------------------------------------------------ Start i poranny plan
select pg_temp.act_as('owner_a');
set local role authenticated;
select is((select string_agg(concat_ws(' ',x->>'who',x->>'arrival',x->>'roomNumber'),', ' order by x->>'arrival') from jsonb_array_elements(public.day_overview(pg_temp.org('owner_a'),pg_temp.today()+10)->'visits') x),'Adam 16:00 4, Ewa 18:30 3, Olga 20:00 5','the day view knows who comes when and to which room');
update public.visits set attention='arrival',arrival_time='19:15' where title='Pokój dwuosobowy' and arrival_time='18:30';
select is((select string_agg((x->>'attention')||' '||coalesce(x->>'arrival','-'),', ' order by x->>'arrival') from jsonb_array_elements(public.day_overview(pg_temp.org('owner_a'),pg_temp.today())->'matters') x where x->>'arrival'='19:15'),'arrival 19:15','a changed hour is something to look at');

-- ------------------------------------------------------------ usuwanie numerów
select is((select (r->>'code')||'|'||(r->>'number')||'|'||(r->>'stays') from pg_temp.save(1,format('[{"id":"%s","number":"3"},{"id":"%s","number":"4"}]',pg_temp.rid(1),pg_temp.rid(2))) r),'busy|5|1','a room with a coming guest cannot disappear');
select is((select (r->>'code')||'|'||(r->>'number') from pg_temp.save(1,'[{"number":"7"}]') r),'busy|3','replacing all numbers does not give the guest another room');
update public.visits set status='cancelled' where organization_id=pg_temp.org('owner_a') and resource_id=pg_temp.rid(1);
select is(pg_temp.save(1,(select jsonb_agg(jsonb_build_object('id',r.id,'number',r.room_number) order by r.room_number)::text from public.booking_resources r where r.twin_of=pg_temp.rid(1)))->>'id',pg_temp.rid(2)::text,'when the main room disappears, the next one takes over the card');
select is(pg_temp.card(pg_temp.rid(2)),'4* 5','the card keeps the other rooms');
select is((select count(*)::integer from public.booking_resources where id=pg_temp.rid(1)),0,'the removed room is gone');
select is((select string_agg(right(id::text,3),' ' order by position) from public.booking_photos where resource_id=pg_temp.rid(2)),'901 902','the photos stay with the card');
select is(pg_temp.save(2,'[]')->>'ok','true','the option can be turned off');
select is((select string_agg(name||'|'||room_number||'|'||coalesce(twin_of::text,'-'),', ' order by name) from public.booking_resources where organization_id=pg_temp.org('owner_a') and kind='room' and name like 'Pokój%'),'Pokój dwuosobowy 4||-, Pokój dwuosobowy 5||-','each room is a separate card again');
select is((select count(*)::integer from public.visits v join public.booking_resources r on r.id=v.resource_id where v.organization_id=pg_temp.org('owner_a') and v.status='booked' and r.name in ('Pokój dwuosobowy 4','Pokój dwuosobowy 5')),2,'guests stay in their rooms');

-- ------------------------------------------------------------ wolne usuniętego pokoju
insert into public.visits(organization_id,kind,title,resource_id,starts_at,ends_at) values(pg_temp.org('owner_a'),'block','Remont',pg_temp.rid(3),pg_temp.at_hour(40,0),pg_temp.at_hour(44,0)),(pg_temp.org('owner_a'),'block','Urlop',null,pg_temp.at_hour(60,0),pg_temp.at_hour(64,0));
insert into public.visits(organization_id,kind,title,resource_id,starts_at,ends_at) values(pg_temp.org('owner_a'),'stay','Domek',pg_temp.rid(3),pg_temp.at_hour(50,15),pg_temp.at_hour(52,11));
delete from public.booking_resources where id=pg_temp.rid(3);
select is((select string_agg(title,' ' order by title) from public.visits where organization_id=pg_temp.org('owner_a') and resource_id is null and status<>'cancelled'),'Domek Urlop','time off of a removed room does not close the whole company');
reset role;
select is((select count(*)::integer from public.booking_resources where organization_id=pg_temp.org('owner_b') and id=pg_temp.rid(50)),1,'the other company is untouched');

select * from finish();
rollback;
