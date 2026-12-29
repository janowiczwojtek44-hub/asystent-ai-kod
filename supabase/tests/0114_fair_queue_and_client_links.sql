begin;
set local search_path=public,extensions,pg_temp;
create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('noisy',gen_random_uuid()),('quiet',gen_random_uuid()),('review',gen_random_uuid()),('none',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','queue-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
update public.system_feature_flags set enabled=true;
grant select on fx to authenticated, service_role;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.act_as_server() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub','',true); perform set_config('request.jwt.claim.role','service_role',true); perform set_config('request.jwt.claims','{"role":"service_role"}',true);
end $$;
create function pg_temp.state(statement text) returns text language plpgsql as $$ begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;
-- Firmy z planem. „none” ma włączone AI, ale nie ma planu ani próby.
insert into public.system_admins(user_id) select user_id from fx where label='none';
insert into public.system_admin_packages(package_key,name,feature_keys,created_by) select 'pgtap-queue','Plan testowy',array['ai_generation'],user_id from fx where label='none';
insert into public.system_admin_package_assignments(organization_id,package_id,starts_at,ends_at,assigned_by)
  select f.organization_id,(select package_id from public.system_admin_packages where package_key='pgtap-queue'),now()-interval '1 day',null,(select user_id from fx where label='none') from fx f where f.label<>'none';
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
  select f.organization_id,k,true,now()-interval '1 day',null,f.user_id from fx f cross join unnest(array['gmail','google_calendar']) k where f.label<>'none'
  on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=null;
delete from public.system_admins where user_id=(select user_id from fx where label='none');
-- Inne firmy z tej bazy nie mogą mieszać się do kolejki. Zmiana zniknie razem z testem.
update public.inbox_channel_settings set mode='off' where organization_id not in (select organization_id from fx);
update public.mailbox_reviews set drafts=false where organization_id not in (select organization_id from fx);
delete from public.inbox_channel_settings where organization_id in (select organization_id from fx);
insert into public.inbox_channel_settings(organization_id,channel,mode) values
  (pg_temp.org('noisy'),'messenger','off'),(pg_temp.org('noisy'),'gmail','suggest'),(pg_temp.org('quiet'),'gmail','triage'),(pg_temp.org('review'),'gmail','off'),(pg_temp.org('none'),'gmail','automatic');
create function pg_temp.mail(target text,name text,minutes integer,patch jsonb default '{}') returns void language plpgsql as $$
begin
  insert into public.inbox_cases(organization_id,channel,source_message_id,sender,message_body,received_at,created_at,needs_ai_reply,last_analyzed_at,in_review,last_error_code)
  values(pg_temp.org(target),coalesce(patch->>'channel','gmail'),name,'Ktoś','Pytanie',now()-make_interval(mins=>minutes),now()-make_interval(mins=>minutes),
    coalesce((patch->>'reply')::boolean,false),case when (patch->>'reply')::boolean then now() end,coalesce((patch->>'review')::boolean,false),patch->>'code');
end $$;
-- „firma/rodzaj/liczba spraw/pierwsza sprawa”
create function pg_temp.next(only_org text default null,only_phase text default null,skip uuid[] default '{}',max_rows integer default 20) returns text language sql as $$
  select coalesce((select f.label||'/'||n.phase||'/'||cardinality(n.case_ids)||'/'||(select c.source_message_id from public.inbox_cases c where c.id=n.case_ids[1])
    from public.next_inbox_ai_cases(case when only_org is not null then pg_temp.org(only_org) end,only_phase,skip,max_rows) n join fx f on f.organization_id=n.organization_id),'-') $$;

select no_plan();
select pg_temp.act_as_server();

-- ------------------------------------------------------------ kolejka: kto może i czyje wiadomości
select ok(has_function_privilege('service_role','public.next_inbox_ai_cases(uuid,text,uuid[],integer)','execute') and not has_function_privilege('authenticated','public.next_inbox_ai_cases(uuid,text,uuid[],integer)','execute')
  and not has_function_privilege('anon','public.next_inbox_ai_cases(uuid,text,uuid[],integer)','execute'),'kolejkę czyta tylko serwer');
select ok(not has_function_privilege('authenticated','asystent_private.inbox_ai_waiting(uuid,text)','execute') and not has_table_privilege('authenticated','asystent_private.inbox_ai_turns','select')
  and (select relrowsecurity from pg_class where oid='asystent_private.inbox_ai_turns'::regclass),'kolejność firm jest niewidoczna z zewnątrz');
select is(pg_temp.next(),'-','pusta kolejka');

select pg_temp.mail('noisy','off-'||n,3000-n,'{"channel":"messenger"}') from generate_series(1,200) n;
select pg_temp.mail('none','plan-'||n,3500-n) from generate_series(1,80) n;
select pg_temp.mail('quiet','q-1',5);
select is(pg_temp.next(),'quiet/triage/1/q-1','280 starszych wiadomości bez AI i bez planu nie zatrzymuje innej firmy');
select is(pg_temp.next(),'quiet/triage/1/q-1','gdy nikt inny nie czeka, ta sama firma dostaje kolejną kolej');

-- ------------------------------------------------------------ kolejka: po kolei
select pg_temp.mail('noisy','n-'||n,2000-n) from generate_series(1,50) n;
select is(pg_temp.next(),'noisy/triage/20/n-1','firma, która jeszcze nie była obsłużona, jest następna; paczka ma najstarsze wiadomości');
select is(pg_temp.next(),'quiet/triage/1/q-1','potem znowu druga, choć pierwszej zostało 50 starszych');
select is(pg_temp.next(max_rows=>3),'noisy/triage/3/n-1','i na zmianę');
select pg_temp.mail('noisy','r-'||n,1000-n,'{"reply":true}') from generate_series(1,30) n;
select is(pg_temp.next(max_rows=>1),'noisy/reply/1/r-1','szkice odpowiedzi mają swoją kolej');
select is(pg_temp.next()||' '||pg_temp.next()||' '||pg_temp.next(),'quiet/triage/1/q-1 noisy/triage/20/n-1 noisy/reply/20/r-1','i nie blokują segregowania innym');
select is(pg_temp.next(skip=>array[pg_temp.org('quiet'),pg_temp.org('noisy')]),'-','pominięte firmy czekają');
update public.inbox_cases set needs_ai_reply=true,last_analyzed_at=now() where source_message_id='q-1';
select is(pg_temp.next('quiet'),'-','szkic nie powstaje w kanale, w którym AI tylko segreguje');

-- ------------------------------------------------------------ kolejka: warunki jak dotąd
select pg_temp.mail('quiet','stara',5000);
select pg_temp.mail('quiet','wstrzymana',10); update public.inbox_cases set ai_paused=true where source_message_id='wstrzymana';
select pg_temp.mail('quiet','potem',10); update public.inbox_cases set ai_retry_at=now()+interval '1 hour' where source_message_id='potem';
select pg_temp.mail('quiet','blad',10,'{"code":"invalid_ai_output"}');
select is(pg_temp.next('quiet'),'-','stara, wstrzymana, odłożona i z błędem nie wracają');
select pg_temp.mail('noisy','brak',9000,'{"reply":true,"code":"ai_missing_knowledge"}');
select is(pg_temp.next('noisy','reply',max_rows=>50),'noisy/reply/31/r-30','dopisana wiedza wraca bez względu na wiek, a właściciel dostaje najnowsze najpierw');
select pg_temp.mail('review','p-1',9000,'{"review":true}'); select pg_temp.mail('review','p-2',10);
select is(pg_temp.next('review'),'-','bez prośby o szkice AI nie czyta poczty z wyłączonym AI');
insert into public.mailbox_reviews(organization_id,channel,status,drafts,finished_at) values(pg_temp.org('review'),'gmail','done',true,now());
select is(pg_temp.next('review'),'review/triage/1/p-1','z prośbą: tylko osoby z przeglądu');
update public.mailbox_reviews set requested_at=now()-interval '8 days' where organization_id=pg_temp.org('review');
select is(pg_temp.next('review'),'-','prośba działa przez tydzień');
select set_config('request.jwt.claim.role','authenticated',true),set_config('request.jwt.claims','{"role":"authenticated"}',true);
select is(pg_temp.state('select * from public.next_inbox_ai_cases()'),'42501','rola serwera jest sprawdzana także w środku');
select is(pg_temp.state($$select public.set_visit_messages(gen_random_uuid(),false,true)$$),'42501','także przy wiadomościach o rezerwacji');
select pg_temp.act_as_server();

-- ------------------------------------------------------------ link do rezerwacji a kartoteka
insert into public.booking_settings(organization_id,trade) values(pg_temp.org('quiet'),'fryzjer') on conflict do nothing;
insert into public.clients(id,organization_id,name,phone,email,marketing_consent_at) values
  ('00000000-0000-4000-8114-000000000001',pg_temp.org('quiet'),'Anna Nowak','+48600100200','anna@test.invalid',now()),('00000000-0000-4000-8114-000000000002',pg_temp.org('quiet'),'Bez Maila','+48600100201',null,now());
insert into public.booking_services(id,organization_id,name,duration_min) values('00000000-0000-4000-8114-000000000009',pg_temp.org('quiet'),'Strzyżenie',60);
create function pg_temp.visit(number integer,client integer,visit_source text,mail text default null,tel text default null) returns void language sql as $$
  insert into public.visits(id,organization_id,client_id,service_id,title,starts_at,ends_at,source,contact_email,contact_phone,wants_earlier)
  values(('00000000-0000-4000-8114-0000000001'||lpad(number::text,2,'0'))::uuid,pg_temp.org('quiet'),('00000000-0000-4000-8114-00000000000'||client)::uuid,'00000000-0000-4000-8114-000000000009','Strzyżenie',
    now()+make_interval(days=>number),now()+make_interval(days=>number,hours=>1),visit_source,mail,tel,true) $$;
create function pg_temp.choose(number integer,turn_on boolean,from_message boolean) returns text language sql as $$
  select public.set_visit_messages(('00000000-0000-4000-8114-0000000001'||lpad(number::text,2,'0'))::uuid,turn_on,from_message) $$;
-- „wyłączone w kartotece/zgoda/wyłączone przy wizycie”
create function pg_temp.card(client integer,number integer) returns text language sql as $$
  select c.reminders_off||'/'||(c.marketing_consent_at is not null)||'/'||v.reminders_off from public.clients c, public.visits v
  where c.id=('00000000-0000-4000-8114-00000000000'||client)::uuid and v.id=('00000000-0000-4000-8114-0000000001'||lpad(number::text,2,'0'))::uuid $$;
select pg_temp.visit(1,1,'online'); select pg_temp.visit(2,1,'online','obcy@test.invalid'); select pg_temp.visit(3,1,'manual'); select pg_temp.visit(4,2,'online','nowy@test.invalid'); select pg_temp.visit(5,2,'online');

select is(pg_temp.choose(1,false,false),'visit','link ze strony po rezerwacji: tylko ta rezerwacja');
select is(pg_temp.card(1,1),'false/true/true','kartoteka i zgoda zostają nietknięte');
select is(pg_temp.choose(2,false,true),'visit','cudzy numer i własny e-mail: link z wiadomości też nie rusza kartoteki');
select is(pg_temp.card(1,2),'false/true/true','kartoteka i zgoda nadal nietknięte');
select is(pg_temp.choose(4,false,true)||' '||pg_temp.choose(5,false,true),'visit visit','kartoteka bez e-maila: nikt nie potwierdził, że to ta osoba');
select is(pg_temp.card(2,4),'false/true/true','jej zgoda zostaje');
select is((select count(*)::integer from asystent_private.waiting_for_slot(pg_temp.org('quiet'),now(),null)),1,'wyłączona rezerwacja nie dostaje propozycji wcześniejszego terminu, a pozostałe tak');
select is(pg_temp.choose(1,true,false)||' '||pg_temp.card(1,1),'visit false/true/false','włączenie z powrotem');
select is(pg_temp.choose(1,false,true)||' '||pg_temp.card(1,1),'client true/false/false','link z wiadomości na adres z kartoteki: rezygnacja ze wszystkiego, razem ze zgodą');
select is(pg_temp.choose(1,true,true)||' '||pg_temp.card(1,1),'client false/false/false','włączenie przypomnień nie przywraca zgody marketingowej');
select is(pg_temp.choose(3,false,false)||' '||pg_temp.card(1,3),'client true/false/false','link do wizyty wpisanej przez firmę dostaje sam klient');
select is(pg_temp.choose(99,false,true),null,'nieznana wizyta');
select ok(has_function_privilege('service_role','public.set_visit_messages(uuid,boolean,boolean)','execute') and not has_function_privilege('authenticated','public.set_visit_messages(uuid,boolean,boolean)','execute')
  and not has_function_privilege('anon','public.set_visit_messages(uuid,boolean,boolean)','execute'),'tylko serwer');
-- Przypomnienia wychodzą w dzień, a wyłączone przy jednej rezerwacji nie wychodzą nigdy.
insert into public.organization_integrations(organization_id,provider,connection_status) values(pg_temp.org('quiet'),'google_gmail','connected') on conflict do nothing;
update public.booking_settings set remind_day=false,remind_soon=true,remind_soon_min=120,recall=false where organization_id=pg_temp.org('quiet');
delete from public.visits where organization_id=pg_temp.org('quiet'); update public.clients set reminders_off=false where organization_id=pg_temp.org('quiet');
insert into public.visits(id,organization_id,client_id,title,starts_at,ends_at,created_at,reminders_off) select ('00000000-0000-4000-8114-00000000020'||n)::uuid,pg_temp.org('quiet'),'00000000-0000-4000-8114-000000000001','Strzyżenie',now()+interval '100 minutes',now()+interval '160 minutes',now()-interval '3 days',n=1 from generate_series(1,2) n;
select is((select coalesce(string_agg(right(m->>'visit_id',1),','),'') from public.claim_visit_messages(5) m where m->>'organization_id'=pg_temp.org('quiet')::text and m->>'type'='remind_soon'),
  case when extract(hour from now() at time zone 'Europe/Warsaw') between 7 and 20 then '2' else '' end,'przypomnienie dostaje tylko ta druga rezerwacja');
select is((select count(*)::integer from regexp_matches((select prosrc from pg_proc where oid='public.claim_visit_messages(integer)'::regprocedure),'not coalesce\(c\.reminders_off,false\) and not v\.reminders_off','g')),3,'warunek jest przy każdym przypomnieniu');

-- ------------------------------------------------------------ jedna strona, jedna firma
insert into public.organization_meta_pages(organization_id,page_id,page_name,page_tasks) select organization_id,'114114','Salon','{MANAGE}' from fx where label in ('noisy','quiet');
insert into public.organization_integrations(organization_id,provider,connection_status) select organization_id,'meta','connected' from fx where label in ('noisy','quiet');
create function pg_temp.choose_page(target text) returns text language sql as $$ select pg_temp.state(format('select public.select_meta_page(%L,%L,%L)',organization_id,user_id,'114114')) from fx where label=target $$;
create function pg_temp.pages() returns text language sql as $$ select string_agg(f.label||':'||coalesce(i.selected_meta_page_id,'-'),' ' order by f.label) from public.organization_integrations i join fx f using(organization_id) where i.provider='meta' $$;
select is(pg_temp.choose_page('noisy')||' '||pg_temp.choose_page('noisy'),'ok ok','pierwsza firma wybiera stronę, także drugi raz');
select is(pg_temp.choose_page('quiet')||' '||pg_temp.pages(),'23505 noisy:114114 quiet:-','druga dostaje odmowę');
update public.organization_integrations set connection_status='reauthorization_required' where organization_id=pg_temp.org('noisy') and provider='meta';
select is(pg_temp.choose_page('quiet'),'ok','po odłączeniu pierwszej strona jest wolna');
select is(pg_temp.pages(),'noisy:114114 quiet:114114','wybór odłączonej firmy nikomu nie przeszkadza');

select * from finish();
rollback;
