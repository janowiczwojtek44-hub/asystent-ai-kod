begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('member_a',gen_random_uuid()),('owner_b',gen_random_uuid()),('owner_c',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','roomnotes-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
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

select plan(33);

-- ------------------------------------------------------------ uprawnienia
select ok(not has_function_privilege('anon','public.save_room_units(uuid,uuid,jsonb)','execute') and has_function_privilege('authenticated','public.save_room_units(uuid,uuid,jsonb)','execute')
  and not has_function_privilege('authenticated','asystent_private.visit_message(public.visits,text)','execute') and not has_function_privilege('authenticated','public.book_visit_online(uuid,jsonb)','execute') and not has_function_privilege('anon','public.book_visit_online(uuid,jsonb)','execute'),'replaced functions kept their grants');
select ok(not has_column_privilege('authenticated','public.booking_photos','room_id','update') and not has_column_privilege('authenticated','public.booking_photos','resource_id','update'),'photos cannot be signed or moved directly');
select ok(not has_function_privilege('anon','asystent_private.sign_room_photos(uuid,uuid,jsonb,uuid[])','execute') and not has_function_privilege('anon','asystent_private.share_out_room_photos(uuid,uuid)','execute'),'strangers cannot sign photos');

-- ------------------------------------------------------------ więcej haseł
select pg_temp.act_as('owner_a');
set local role authenticated;
insert into public.booking_settings(organization_id,trade,mode) values(pg_temp.org('owner_a'),'noclegi','stays');
insert into public.booking_resources(id,organization_id,kind,name,description,price_gr,capacity,position,features) values
  (pg_temp.rid(1),pg_temp.org('owner_a'),'room','Pokój dwuosobowy','Cichy pokój',25000,2,1,(select array_agg('Hasło numer '||n) from generate_series(1,30) n)),
  (pg_temp.rid(2),pg_temp.org('owner_a'),'room','Pokój 4','stary opis',25000,2,2,'{}'),
  (pg_temp.rid(3),pg_temp.org('owner_a'),'room','Domek','',50000,6,3,'{}');
select is((select cardinality(features) from public.booking_resources where id=pg_temp.rid(1)),30,'a room can have thirty features');
select is(pg_temp.insert_state(format('update public.booking_resources set features=(select array_agg(n::text) from generate_series(1,31) n) where id=%L',pg_temp.rid(3))),'23514','but not more');
select is(pg_temp.insert_state(format('update public.booking_resources set room_note=repeat(%L,121) where id=%L','x',pg_temp.rid(3))),'23514','a room note has a limit');

insert into public.booking_photos(id,organization_id,resource_id,position,width,height) values
  (pg_temp.rid(901),pg_temp.org('owner_a'),pg_temp.rid(1),0,1600,1067),(pg_temp.rid(902),pg_temp.org('owner_a'),pg_temp.rid(1),1,1600,1067),(pg_temp.rid(903),pg_temp.org('owner_a'),pg_temp.rid(1),2,1600,1067),
  (pg_temp.rid(911),pg_temp.org('owner_a'),pg_temp.rid(2),0,1600,1067),(pg_temp.rid(921),pg_temp.org('owner_a'),pg_temp.rid(3),0,1600,1067);
create function pg_temp.save(room integer, units text) returns jsonb language sql as $$ select public.save_room_units(pg_temp.org('owner_a'),pg_temp.rid(room),units::jsonb) $$;
create function pg_temp.card(room uuid) returns text language sql as $$
  select string_agg(r.room_number||case when r.twin_of is null then '*' else '' end||':'||r.room_note,' / ' order by r.room_number) from public.booking_resources r where r.organization_id=pg_temp.org('owner_a') and (r.id=room or r.twin_of=room) $$;
create function pg_temp.photos(room uuid) returns text language sql as $$
  select string_agg(right(p.id::text,3)||coalesce('='||r.room_number,''),' ' order by p.position,p.id) from public.booking_photos p left join public.booking_resources r on r.id=p.room_id where p.resource_id=room $$;

-- ------------------------------------------------------------ opisy i podpisy zdjęć
select is(pg_temp.save(1,format('[{"id":"%s","number":"3","note":" widok na las ","photos":["%s"]},{"id":"%s","number":"4","note":"widok na staw","photos":[]},{"number":"5","note":"","photos":["%s","%s"]}]',pg_temp.rid(1),pg_temp.rid(901),pg_temp.rid(2),pg_temp.rid(902),pg_temp.rid(921)))->>'ok','true','each room can be described');
select is(pg_temp.card(pg_temp.rid(1)),'3*:widok na las / 4:widok na staw / 5:','every room keeps its own note');
select is(pg_temp.photos(pg_temp.rid(1)),'901=3 902=5 903 911=4','photos are signed, also for a new room, and the joined room brings its own');
select is(pg_temp.photos(pg_temp.rid(3)),'921','a photo of another card cannot be signed');
update public.booking_resources set description='Nowy opis',price_gr=26000 where id=pg_temp.rid(1);
select is(pg_temp.card(pg_temp.rid(1)),'3*:widok na las / 4:widok na staw / 5:','a change of the card leaves the notes alone');
select is(pg_temp.save(1,(select jsonb_agg(jsonb_build_object('id',r.id,'number',r.room_number))::text from public.booking_resources r where r.id=pg_temp.rid(1) or r.twin_of=pg_temp.rid(1)))->>'ok','true','the previous version of the app still works');
select is(pg_temp.card(pg_temp.rid(1))||' | '||pg_temp.photos(pg_temp.rid(1)),'3*:widok na las / 4:widok na staw / 5: | 901=3 902=5 903 911=4','and does not lose notes or signatures');
select is(pg_temp.save(1,format('[{"id":"%s","number":"3","note":"%s"}]',pg_temp.rid(1),repeat('x',121)))->>'code','invalid','a too long note is refused');
select is(pg_temp.affected(format('update public.booking_photos set position=5 where id=%L',pg_temp.rid(903))),1,'the order can still be changed');
select is(pg_temp.insert_state(format('update public.booking_photos set room_id=%L where id=%L',pg_temp.rid(2),pg_temp.rid(903))),'42501','a signature goes only through the card');
reset role;

-- ------------------------------------------------------------ obca firma i pracownik
select pg_temp.act_as('owner_b');
set local role authenticated;
select is(pg_temp.insert_state(format('select asystent_private.sign_room_photos(%L,%L,%L,null)',pg_temp.org('owner_a'),pg_temp.rid(1),'[]')),'42501','another company cannot sign photos');
select is(pg_temp.insert_state(format('select asystent_private.share_out_room_photos(%L,%L)',pg_temp.org('owner_a'),pg_temp.rid(1))),'42501','or move them');
reset role;
select pg_temp.act_as('member_a');
set local role authenticated;
select is(pg_temp.insert_state(format('select asystent_private.sign_room_photos(%L,%L,%L,null)',pg_temp.org('owner_a'),pg_temp.rid(1),'[]')),'42501','a member cannot sign photos');
reset role;

-- ------------------------------------------------------------ gość wybiera pokój
select pg_temp.act_as_server();
set local role service_role;
update public.booking_settings set slug='folwark-opisy',online_enabled=true,horizon_days=365 where organization_id=pg_temp.org('owner_a');
create function pg_temp.book(who text, extra jsonb default '{}') returns jsonb language sql as $$
  select public.book_visit_online(pg_temp.org('owner_a'), jsonb_build_object('kind','stay','starts_at',pg_temp.at_hour(10,15),'ends_at',pg_temp.at_hour(12,11),'name',who,'phone','+48601'||lpad(abs(hashtext(who)%1000000)::text,6,'0'),'title','Pokój dwuosobowy',
    'price_gr',50000,'candidates',(select jsonb_agg(r.id order by r.room_number) from public.booking_resources r where r.id=pg_temp.rid(1) or r.twin_of=pg_temp.rid(1))) || extra) $$;
create function pg_temp.seen(who text) returns text language sql as $$
  select concat_ws('|',m->'visit'->>'roomNumber',m->'visit'->>'roomNote',m->'visit'->>'roomChosen') from (select public.get_visit_message(v.id,'confirm') m from public.visits v join public.clients c on c.id=v.client_id where v.organization_id=pg_temp.org('owner_a') and c.name=who) q $$;
select is(pg_temp.book('Ewa',jsonb_build_object('candidates',jsonb_build_array(pg_temp.rid(2)),'room_chosen',true))->>'ok','true','a guest can choose the room');
select is(pg_temp.seen('Ewa'),'4|widok na staw|true','the message knows which room the guest chose');
select is(pg_temp.book('Adam',jsonb_build_object('candidates',jsonb_build_array(pg_temp.rid(2)),'room_chosen',true))->>'code','slot_taken','the same room cannot be chosen twice');
select is(pg_temp.book('Olga')->>'ok','true','a guest does not have to choose');
select is(pg_temp.seen('Olga'),'3|widok na las|false','then the room is not the choice of the guest');
reset role;
select is(pg_temp.insert_state(format('insert into public.visits(organization_id,kind,title,starts_at,ends_at,room_chosen) values(%L,%L,%L,now(),now()+interval %L,true)',pg_temp.org('owner_a'),'visit','x','1 hour')),'23514','only a stay has a chosen room');
select pg_temp.act_as('owner_a');
set local role authenticated;
update public.visits set note='uwaga' where resource_id=pg_temp.rid(2);
select is((select room_chosen from public.visits where resource_id=pg_temp.rid(2) and kind='stay'),true,'a change that keeps the room keeps the choice');
update public.visits set resource_id=(select id from public.booking_resources where twin_of=pg_temp.rid(1) and room_number='5') where resource_id=pg_temp.rid(2) and kind='stay';
select is((select v.room_chosen from public.visits v join public.booking_resources r on r.id=v.resource_id where r.room_number='5' and r.organization_id=pg_temp.org('owner_a')),false,'a room given by the owner is not the choice of the guest');

-- ------------------------------------------------------------ rozdzielanie i usuwanie
select is(pg_temp.save(1,'[]')->>'ok','true','the card can be split');
select is((select string_agg(name||'|'||room_number||'|'||room_note||'|'||replace(description,E'\n','+'),', ' order by name) from public.booking_resources where organization_id=pg_temp.org('owner_a') and name like 'Pokój%'),
  'Pokój dwuosobowy 3|||Nowy opis+widok na las, Pokój dwuosobowy 4|||Nowy opis+widok na staw, Pokój dwuosobowy 5|||Nowy opis','the note of a room moves to its description');
select is((select string_agg(r.name||': '||coalesce(pg_temp.photos(r.id),'-'),', ' order by r.name) from public.booking_resources r where r.organization_id=pg_temp.org('owner_a') and r.name like 'Pokój%'),
  'Pokój dwuosobowy 3: 901 903, Pokój dwuosobowy 4: 911, Pokój dwuosobowy 5: 902','signed photos go to their rooms, the rest stays');
select is(pg_temp.save(3,format('[{"id":"%s","number":"1","photos":[]},{"number":"2","photos":["%s"]}]',pg_temp.rid(3),pg_temp.rid(921)))->>'ok','true','another card');
select is(pg_temp.save(3,format('[{"id":"%s","number":"1"}]',pg_temp.rid(3)))->>'ok','true','a number can be removed');
select is(pg_temp.photos(pg_temp.rid(3)),'921','a photo of a removed number stays on the card without a signature');
reset role;

select * from finish();
rollback;
