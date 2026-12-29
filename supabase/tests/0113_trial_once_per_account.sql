begin;
set local search_path=public,extensions,pg_temp;
create temp table f(label text primary key,user_id uuid not null,organization_id uuid);
insert into f(label,user_id) values('first',gen_random_uuid()),('second',gen_random_uuid()),('third',gen_random_uuid()),('early',gen_random_uuid()),('gift',gen_random_uuid()),('paid',gen_random_uuid()),('admin',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','once-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from f;
update f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.system_admins(user_id) select user_id from f where label='admin';
update public.system_feature_flags set enabled=true;
-- Limit dzienny wszystkich prób ma swój test w 0112. Tu nie może przeszkadzać.
update public.ai_usage set created_at=now()-interval '3 days' where ai_source='trial';
grant select on f to authenticated, service_role;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from f where label=target $$;
create function pg_temp.uid(target text) returns uuid language sql as $$ select user_id from f where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',coalesce(pg_temp.uid(target)::text,''),true);
  perform set_config('request.jwt.claim.role',case when target='server' then 'service_role' else 'authenticated' end,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(target),'role',case when target='server' then 'service_role' else 'authenticated' end)::text,true);
end $$;
create function pg_temp.start_trial(target text) returns void language plpgsql as $$ begin perform pg_temp.act_as(target); perform public.start_free_trial(); perform pg_temp.act_as('server'); end $$;
create function pg_temp.mail(target text,mail_provider text,address text) returns void language sql as $$
  insert into public.organization_integrations(organization_id,provider,connection_status,provider_account_email) values(pg_temp.org(target),mail_provider,'connected',address) $$;
create function pg_temp.page(target text,page text) returns void language plpgsql as $$
begin
  insert into public.organization_meta_pages(organization_id,page_id,page_name) values(pg_temp.org(target),page,'Strona testowa') on conflict do nothing;
  insert into public.organization_integrations(organization_id,provider,connection_status,selected_meta_page_id) values(pg_temp.org(target),'meta','connected',page);
end $$;
create function pg_temp.spend(target text,cost numeric,source text) returns void language sql as $$
  insert into public.ai_usage(organization_id,user_id,operation,feature,model,input_tokens,output_tokens,status,provider,provider_cost_usd,ai_source)
  values(pg_temp.org(target),pg_temp.uid(target),'reply_suggestion','inbox_classification','m',1,1,'succeeded','openrouter',cost,source) $$;
-- „budżet|odpowiedzi|blokada”
create function pg_temp.state(target text) returns text language sql as $$
  select trim_scale((a->>'budget')::numeric)||'|'||(a->>'limit')||'|'||coalesce(a->>'locked','-') from public.ai_allowance(pg_temp.org(target)) a $$;
create function pg_temp.reserve(target text,source text) returns uuid language sql as $$ select public.reserve_scheduled_ai_usage(pg_temp.uid(target),pg_temp.org(target),1,source||':openrouter:m') $$;

select no_plan();
select pg_temp.act_as('server');

-- firma administratora pisze na kluczu serwera
select is(public.ai_allowance(pg_temp.org('admin'))->>'source','platform','firma administratora korzysta z klucza serwera');
select is(pg_temp.state('admin'),'5|1200|-','z limitem jak w Komplecie');
select isnt(public.ai_allowance(pg_temp.org('admin'))->>'resetsAt',null,'limit odnawia się pierwszego');
select isnt(pg_temp.reserve('admin','platform'),null,'rezerwacja przechodzi');
select ok(pg_temp.org('admin')=any(public.ai_ready_organizations(array[pg_temp.org('admin')])),'kolejka ją obsługuje');
select pg_temp.spend('admin',5,'platform');
select throws_ok($$select pg_temp.reserve('admin','platform')$$,'P0001','ai_budget_reached','po pięciu dolarach koniec do pierwszego');
insert into public.organization_members(organization_id,user_id,role) values(pg_temp.org('third'),pg_temp.uid('admin'),'admin');
select is(public.ai_allowance(pg_temp.org('third'))->>'source','manual','firma klienta, w której administrator tylko pomaga, nie pisze na nasz koszt');
delete from public.organization_members where organization_id=pg_temp.org('third') and user_id=pg_temp.uid('admin');

-- próba bez podłączonego konta: 30 odpowiedzi
select pg_temp.start_trial('first');
select is(pg_temp.state('first'),'0.1|30|connect','bez podłączonego konta 30 odpowiedzi');
select isnt(pg_temp.reserve('first','trial'),null,'asystent pisze od razu');
select pg_temp.spend('first',0.05,'trial');
select is((public.ai_allowance(pg_temp.org('first'))->>'used')::int,15,'połowa z trzydziestu');
select pg_temp.spend('first',0.05,'trial');
select throws_ok($$select pg_temp.reserve('first','trial')$$,'P0001','ai_trial_connect','po trzydziestu trzeba podłączyć konto, a błąd ma własną nazwę');
insert into public.inbox_cases(organization_id,channel,source_message_id,ai_retry_at) values(pg_temp.org('first'),'gmail','t113-1',now()+interval '20 hours');
select pg_temp.mail('first','google_gmail','Jan.Kowal.T113+sklep@gmail.com');
select is(pg_temp.state('first'),'1|300|-','podłączona skrzynka odblokowuje całe 300');
select is((public.ai_allowance(pg_temp.org('first'))->>'used')::int,30,'to, co już napisał, liczy się dalej');
select is((select ai_retry_at from public.inbox_cases where source_message_id='t113-1'),null,'czekające wiadomości ruszają od razu');
select isnt(pg_temp.reserve('first','trial'),null,'asystent pisze dalej');
select is((select count(*) from public.free_trial_account_claims where organization_id=pg_temp.org('first')),1::bigint,'zostaje jeden ślad');
select ok(not exists(select 1 from public.free_trial_account_claims c where to_jsonb(c)::text ilike '%kowal%'),'bez adresu, sam skrót');

-- ta sama skrzynka w nowej firmie, zapisana inaczej i podłączona inną drogą
select pg_temp.start_trial('second');
select pg_temp.mail('second','imap_mail','jankowalt113@googlemail.com');
select is(pg_temp.state('second'),'0|0|reused','ta sama skrzynka nie dostaje drugiej próby');
select throws_ok($$select pg_temp.reserve('second','trial')$$,'P0001','ai_trial_reused','błąd mówi, o co chodzi');
select pg_temp.act_as('second'); set local role authenticated;
select is(public.get_ai_allowance(pg_temp.org('second'))->>'locked','reused','właściciel widzi powód');
select ok(not (public.get_ai_allowance(pg_temp.org('second'))?|array['budget','spent']),'bez kwot');
select throws_ok($$select * from public.free_trial_account_claims$$,'42501',null,'zapisanych skrótów klient nie przeczyta');
select throws_ok($$select asystent_private.trial_lock(pg_temp.org('first'))$$,'42501',null,'ani nie sprawdzi cudzej firmy');
reset role; select pg_temp.act_as('server');
update public.free_trial_account_claims set organization_id=null where organization_id=pg_temp.org('first');
select is(pg_temp.state('second'),'0|0|reused','także gdy pierwsza firma usunęła konto');
select is((select confdeltype::text from pg_constraint where conrelid='public.free_trial_account_claims'::regclass and contype='f'),'n','usunięcie firmy zostawia skrót');
delete from public.organization_integrations where organization_id=pg_temp.org('second');
select is(pg_temp.state('second'),'0.1|30|connect','po odłączeniu zostaje mała próba');
select pg_temp.mail('second','imap_mail','biuro@t113.invalid');
select is(pg_temp.state('second'),'1|300|-','własna skrzynka daje pełną');

-- strona na Facebooku i numer WhatsApp
select pg_temp.page('second','113000001');
select pg_temp.start_trial('third');
select pg_temp.page('third','113000002');
select is(pg_temp.state('third'),'1|300|-','inna strona, pełna próba');
insert into public.organization_meta_pages(organization_id,page_id,page_name) values(pg_temp.org('third'),'113000001','Strona testowa');
select is(pg_temp.state('third'),'1|300|-','sama lista stron niczego nie zmienia');
update public.organization_integrations set selected_meta_page_id='113000001' where organization_id=pg_temp.org('third') and provider='meta';
select is(pg_temp.state('third'),'0|0|reused','liczy się strona wybrana do pracy');
update public.organization_integrations set selected_meta_page_id='113000002' where organization_id=pg_temp.org('third') and provider='meta';
select is(pg_temp.state('third'),'1|300|-','powrót do własnej strony zdejmuje blokadę');
insert into public.organization_integrations(organization_id,provider,connection_status) values(pg_temp.org('second'),'whatsapp','connected'),(pg_temp.org('third'),'whatsapp','connected');
insert into public.organization_whatsapp_numbers(organization_id,phone_number_id,waba_id) values(pg_temp.org('second'),'113000113','113000114');
delete from public.organization_whatsapp_numbers where organization_id=pg_temp.org('second');
insert into public.organization_whatsapp_numbers(organization_id,phone_number_id,waba_id) values(pg_temp.org('third'),'113000113','113000114');
select is(pg_temp.state('third'),'0|0|reused','ten sam numer WhatsApp też działa raz');

-- konto podłączone przed startem próby
select pg_temp.mail('early','microsoft_outlook','early@t113.invalid');
select is((select count(*) from public.free_trial_account_claims where organization_id=pg_temp.org('early')),0::bigint,'bez próby niczego nie zapisujemy');
select pg_temp.start_trial('early');
select is(pg_temp.state('early'),'1|300|-','od pierwszej minuty pełna próba');

-- próba od administratora i płatny plan nie mają tej blokady
select pg_temp.mail('gift','imap_mail','early@t113.invalid');
insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
  select package_id,pg_temp.org('gift'),pg_temp.uid('gift'),now()-interval '1 minute',now()+interval '30 days',pg_temp.uid('admin') from public.system_admin_packages where is_trial and active;
select is(pg_temp.state('gift'),'1|300|-','próba od administratora jest pełna mimo użytej skrzynki');
insert into public.system_admin_packages(package_key,name,feature_keys,created_by,monthly_cost_limit_usd,ai_answers) values('t113-pro','T113 Komplet',array['gmail','ai_generation'],pg_temp.uid('admin'),5,1200);
select pg_temp.mail('paid','imap_mail','early@t113.invalid');
select public.assign_system_admin_package(pg_temp.uid('admin'),pg_temp.uid('paid'),(select package_id from public.system_admin_packages where package_key='t113-pro'),now()-interval '1 minute',null);
select is(pg_temp.state('paid'),'5|1200|-','plan płatny nie patrzy na próby');
select is((select count(*) from public.free_trial_account_claims where organization_id=pg_temp.org('paid')),0::bigint,'i nie zostawia śladu');

-- zabezpieczenia tabeli
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.free_trial_account_claims'::regclass),'RLS włączone');
select is((select count(*) from information_schema.role_table_grants where table_schema='public' and table_name='free_trial_account_claims' and grantee in ('anon','authenticated')),0::bigint,'klient nie ma żadnych praw');
select * from finish();
rollback;
