begin;
set local search_path=public,extensions,pg_temp;
create temp table f(label text primary key,user_id uuid not null,organization_id uuid);
insert into f(label,user_id) values('paid',gen_random_uuid()),('cheap',gen_random_uuid()),('trial',gen_random_uuid()),('none',gen_random_uuid()),('admin',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','budget-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from f;
update f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.system_admins(user_id) select user_id from f where label='admin';
update public.system_feature_flags set enabled=true;
grant select on f to authenticated, service_role;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from f where label=target $$;
create function pg_temp.uid(target text) returns uuid language sql as $$ select user_id from f where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',coalesce(pg_temp.uid(target)::text,''),true);
  perform set_config('request.jwt.claim.role',case when target='server' then 'service_role' else 'authenticated' end,true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',pg_temp.uid(target),'role',case when target='server' then 'service_role' else 'authenticated' end)::text,true);
end $$;
create function pg_temp.spend(target text,cost numeric,source text,op text default 'reply_suggestion',at timestamptz default now(),state text default 'succeeded') returns void language sql as $$
  insert into public.ai_usage(organization_id,user_id,operation,feature,model,input_tokens,output_tokens,status,provider,provider_cost_usd,ai_source,created_at)
  values(pg_temp.org(target),pg_temp.uid(target),op,'inbox_classification','m',1,1,state,'openrouter',cost,source,at) $$;
insert into public.system_admin_packages(package_key,name,feature_keys,created_by,monthly_cost_limit_usd,ai_answers) values
  ('t112-pro','T112 Komplet',array['gmail','ai_generation','social_publish'],pg_temp.uid('admin'),5,1200),
  ('t112-cal','T112 Kalendarz',array['google_calendar'],pg_temp.uid('admin'),0,0);
select pg_temp.act_as('server');
select public.assign_system_admin_package(pg_temp.uid('admin'),pg_temp.uid('paid'),(select package_id from public.system_admin_packages where package_key='t112-pro'),now()-interval '1 minute',null);
select public.assign_system_admin_package(pg_temp.uid('admin'),pg_temp.uid('cheap'),(select package_id from public.system_admin_packages where package_key='t112-cal'),now()-interval '1 minute',null);

select no_plan();

-- plan płatny: budżet w dolarach, dla klienta w odpowiedziach
select is(public.ai_allowance(pg_temp.org('paid'))->>'source','platform','firma z planem korzysta z płatnego klucza');
select is((public.ai_allowance(pg_temp.org('paid'))->>'used')::int,0,'na początku nic nie zużyła');
select is(public.ai_allowance(pg_temp.org('paid'))->>'paused','false','pisanie jest włączone');
update public.ai_provider_controls set enabled=false where provider='openrouter';
select is(public.ai_allowance(pg_temp.org('paid'))->>'paused','true','administrator zatrzymuje pisanie u wszystkich jednym wyłącznikiem');
update public.ai_provider_controls set enabled=true where provider='openrouter';
select pg_temp.spend('paid',2.5,'platform');
select pg_temp.spend('paid',9,'own');
select pg_temp.spend('paid',0.4,'trial');
select pg_temp.spend('paid',9,'platform','reply_suggestion',asystent_private.ai_month_start()-interval '1 minute');
select is((public.ai_allowance(pg_temp.org('paid'))->>'spent')::numeric,2.5,'liczy się tylko płatny klucz i tylko ten miesiąc');
select is((public.ai_allowance(pg_temp.org('paid'))->>'used')::int,600,'połowa budżetu to połowa odpowiedzi');
select isnt(public.reserve_scheduled_ai_usage(pg_temp.uid('paid'),pg_temp.org('paid'),1,'platform:openrouter:google/gemma-4-31b-it'),null,'w budżecie rezerwacja przechodzi');
select is((select ai_source||'|'||provider||'|'||model from public.ai_usage_reservations where organization_id=pg_temp.org('paid') order by created_at desc limit 1),'platform|openrouter|google/gemma-4-31b-it','rezerwacja pamięta źródło, dostawcę i model');
select pg_temp.spend('paid',null,'platform');
select is((public.ai_allowance(pg_temp.org('paid'))->>'spent')::numeric,2.503,'udane zapytanie bez ceny też kosztuje');
select pg_temp.spend('paid',2.495,'platform');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('paid'),pg_temp.org('paid'),1,'platform:openrouter:m')$$,'P0001','ai_budget_reached','rezerwacja w toku też zajmuje budżet, a błąd ma własną nazwę');
select isnt(public.reserve_scheduled_ai_usage(pg_temp.uid('paid'),pg_temp.org('paid'),1,'byok:openai:gpt'),null,'własny klucz firmy nie ma naszego limitu');
select pg_temp.act_as('paid'); set local role authenticated;
select is(public.get_ai_allowance(pg_temp.org('paid'))->>'percent','99','klient widzi procent');
select ok(not (public.get_ai_allowance(pg_temp.org('paid'))?|array['budget','spent','pool','poolSpent']),'klient nie widzi dolarów');
select is(public.get_ai_allowance(pg_temp.org('paid'))->>'own','false','firma nie ma własnego klucza');
select throws_ok($$select public.get_ai_allowance(pg_temp.org('trial'))$$,'42501',null,'cudzej firmy nie sprawdzi');
select throws_ok($$select public.ai_allowance(pg_temp.org('paid'))$$,'42501',null,'funkcja z kwotami jest tylko dla serwera');
reset role;

-- większy budżet budzi kolejkę od razu
insert into public.inbox_cases(organization_id,channel,source_message_id,ai_retry_at) values(pg_temp.org('paid'),'gmail','t112-1',now()+interval '9 days'),(pg_temp.org('paid'),'gmail','t112-2',now()+interval '3 minutes');
select pg_temp.act_as('server');
select throws_ok($$select public.set_system_admin_package_ai(pg_temp.uid('paid'),(select package_id from public.system_admin_packages where package_key='t112-pro'),9,10)$$,'42501',null,'budżet zmienia tylko administrator');
select public.set_system_admin_package_ai(pg_temp.uid('admin'),(select package_id from public.system_admin_packages where package_key='t112-pro'),10,2000);
select is((select ai_retry_at from public.inbox_cases where source_message_id='t112-1'),null,'wiadomość odłożona do pierwszego wraca do kolejki');
select isnt((select ai_retry_at from public.inbox_cases where source_message_id='t112-2'),null,'wiadomość w obróbce zostaje zablokowana');
select isnt(public.reserve_scheduled_ai_usage(pg_temp.uid('paid'),pg_temp.org('paid'),1,'platform:openrouter:m'),null,'po zwiększeniu budżetu AI znów pisze');

-- plan bez AI
select is((public.ai_allowance(pg_temp.org('cheap'))->>'budget')::numeric,0::numeric,'Kalendarz ma budżet zero');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('cheap'),pg_temp.org('cheap'),1,'platform:openrouter:m')$$,'42501',null,'plan bez pisania przez AI nie rezerwuje niczego');

-- próba: 14 dni i jednorazowo 1 dolar na AI (z podłączoną skrzynką; próbę bez niej sprawdza 0113)
insert into public.organization_integrations(organization_id,provider,connection_status,provider_account_email) values(pg_temp.org('trial'),'google_gmail','connected','t112@t112.invalid');
select pg_temp.act_as('trial'); set local role authenticated;
select ok((select ends between now()+interval '13 days 23 hours' and now()+interval '14 days 1 minute' from (select public.start_free_trial() as ends offset 0) s),'próba trwa 14 dni');
reset role; select pg_temp.act_as('server');
select is(public.ai_allowance(pg_temp.org('trial'))->>'source','trial','próba ma osobny budżet');
select is((public.ai_allowance(pg_temp.org('trial'))->>'budget')::numeric::integer||'|'||(public.ai_allowance(pg_temp.org('trial'))->>'limit'),'1|300','jeden dolar, czyli około 300 odpowiedzi');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('trial'),pg_temp.org('trial'),1,'platform:openrouter:m')$$,'P0001','ai_plan_required','próba nie wyda budżetu planu');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('paid'),pg_temp.org('paid'),1,'trial:openrouter:m')$$,'P0001','ai_plan_required','a plan budżetu próby');
select isnt(public.reserve_scheduled_ai_usage(pg_temp.uid('trial'),pg_temp.org('trial'),1,'trial:openrouter:google/gemma-4-31b-it:beta'),null,'próba rezerwuje zapytanie');
select is((select model||'|'||reserved_cost_usd::numeric(6,3) from public.ai_usage_reservations where organization_id=pg_temp.org('trial') order by created_at desc limit 1),'google/gemma-4-31b-it:beta|0.003','dwukropek w nazwie modelu zostaje, a koszt jest zajęty');
select pg_temp.spend('trial',9,'trial','reply_suggestion',now()-interval '1 day');
select is((public.ai_allowance(pg_temp.org('trial'))->>'spent')::numeric,0::numeric,'liczy się tylko to, co wydane od początku próby');
select pg_temp.spend('trial',0.5,'trial') from generate_series(1,1);
select is((public.ai_allowance(pg_temp.org('trial'))->>'used')::int,150,'pół dolara to połowa odpowiedzi');
-- dzienny limit wszystkich prób razem: 200 założonych kont nie wyczyści naszego konta AI
select is((public.ai_allowance(pg_temp.org('trial'))->>'pool')::numeric,2.0,'wszystkie próby razem mają 2 dolary dziennie');
insert into public.ai_usage(organization_id,user_id,operation,feature,model,input_tokens,output_tokens,status,provider,provider_cost_usd,ai_source) values(pg_temp.org('none'),pg_temp.uid('none'),'reply_suggestion','inbox_classification','inna-proba',1,1,'succeeded','openrouter',2,'trial');
select ok((public.ai_allowance(pg_temp.org('trial'))->>'poolSpent')::numeric>=2.5,'liczą się wydatki wszystkich prób');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('trial'),pg_temp.org('trial'),1,'trial:openrouter:m')$$,'P0001','ai_trial_pool','po przekroczeniu dziennego limitu próby czekają do jutra');
update public.ai_usage set created_at=now()-interval '2 days' where ai_source='trial' and organization_id<>pg_temp.org('trial');
select isnt(public.reserve_scheduled_ai_usage(pg_temp.uid('trial'),pg_temp.org('trial'),1,'trial:openrouter:m'),null,'następnego dnia ruszają same');
select pg_temp.spend('trial',0.495,'trial');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('trial'),pg_temp.org('trial'),1,'trial:openrouter:m')$$,'P0001','ai_trial_limit','po wydaniu dolara AI w próbie się kończy');

-- e-mail trzy dni przed końcem
insert into public.organization_integrations(organization_id,provider,connection_status) values(pg_temp.org('trial'),'google_gmail','connected') on conflict do nothing;
select is((select count(*) from public.claim_trial_reminders(20) r where r->>'organization_id'=pg_temp.org('trial')::text),0::bigint,'dwa tygodnie przed końcem cisza');
update public.system_admin_package_assignments set starts_at=now()-interval '11 days 1 hour',ends_at=now()+interval '2 days 23 hours' where organization_id=pg_temp.org('trial');
create temp table reminder as select r from public.claim_trial_reminders(20) r where r->>'organization_id'=pg_temp.org('trial')::text;
select case when extract(hour from now() at time zone 'Europe/Warsaw') between 8 and 18
  then is((select (r->>'written')::int from reminder),3,'trzy dni przed końcem jeden e-mail z liczbą odpowiedzi')
  else is((select count(*) from reminder),0::bigint,'w nocy nikogo nie budzimy') end;
select is((select count(*) from public.claim_trial_reminders(20) r where r->>'organization_id'=pg_temp.org('trial')::text),0::bigint,'drugiego e-maila nie ma');

-- po próbie: wiadomości przychodzą, AI nie pisze
select is(public.collects_inbox(pg_temp.org('trial')),true,'w trakcie próby wiadomości przychodzą');
update public.system_admin_package_assignments set ends_at=now()-interval '1 minute' where organization_id=pg_temp.org('trial');
update public.user_feature_overrides set starts_at=now()-interval '11 days',ends_at=now()-interval '1 minute' where organization_id=pg_temp.org('trial');
update public.organization_feature_entitlements set starts_at=now()-interval '11 days',ends_at=now()-interval '1 minute' where organization_id=pg_temp.org('trial');
update public.ai_usage set created_at=now()-interval '1 hour' where organization_id=pg_temp.org('trial');
select is(public.ai_allowance(pg_temp.org('trial'))->>'source','none','po próbie AI nie pisze');
select throws_ok($$select public.reserve_scheduled_ai_usage(pg_temp.uid('trial'),pg_temp.org('trial'),1,'byok:openrouter:m:free')$$,'P0001','ai_plan_required','także na własnym kluczu');
select is(public.collects_inbox(pg_temp.org('trial')),true,'wiadomości dalej przychodzą');
select ok(not pg_temp.org('trial')=any(public.ai_ready_organizations(array[pg_temp.org('trial'),pg_temp.org('paid')])),'kolejka AI pomija firmę bez planu');
select ok(pg_temp.org('paid')=any(public.ai_ready_organizations(array[pg_temp.org('trial'),pg_temp.org('paid')])),'a firmy z planem nie');
select pg_temp.act_as('trial'); set local role authenticated;
select is(public.get_ai_allowance(pg_temp.org('trial'))->>'ended','trial','właściciel widzi, co się skończyło');
select is((public.get_ai_allowance(pg_temp.org('trial'))->>'written')::int,3,'i ile odpowiedzi napisał asystent');
select public.stop_inbox_collecting(pg_temp.org('trial'));
select is(public.get_ai_allowance(pg_temp.org('trial'))->>'collectUntil',null,'może też zatrzymać odbieranie');
select throws_ok($$select public.stop_inbox_collecting(pg_temp.org('paid'))$$,'42501',null,'ale tylko w swojej firmie');
reset role; select pg_temp.act_as('server');
select is(public.collects_inbox(pg_temp.org('trial')),false,'i wtedy naprawdę przestajemy');
update public.system_admin_package_assignments set collect_stopped_at=null,starts_at=now()-interval '60 days',ends_at=now()-interval '31 days' where organization_id=pg_temp.org('trial');
select is(public.collects_inbox(pg_temp.org('trial')),false,'po 30 dniach też');

-- odebrany pakiet to nie koniec próby
select public.remove_system_admin_user_package(pg_temp.uid('admin'),pg_temp.uid('paid'));
select is(public.collects_inbox(pg_temp.org('paid')),false,'po odebraniu pakietu przez administratora nic nie odbieramy');
-- zawsze bez planu
select is(public.ai_allowance(pg_temp.org('none'))->>'source','none','firma bez planu i próby nie ma AI');
select is(public.collects_inbox(pg_temp.org('none')),false,'ani odbierania wiadomości');
-- własny płatny klucz: nasz limit go nie dotyczy, więc aplikacja nie straszy komunikatem
insert into public.organization_ai_providers(organization_id,provider,encrypted_api_key,model,cost_consent_at,updated_by) values(pg_temp.org('cheap'),'openai',repeat('x',60),'gpt',now(),pg_temp.uid('cheap'));
select pg_temp.act_as('cheap'); set local role authenticated;
select is(public.get_ai_allowance(pg_temp.org('cheap'))->>'own','true','firma ma własny klucz');
reset role; select pg_temp.act_as('server');

-- panel administratora i cennik
select ok((public.get_system_admin_ai_costs(pg_temp.uid('admin'))->>'totalUsd')::numeric>=4.99,'administrator widzi koszt miesiąca');
select ok(public.get_system_admin_ai_costs(pg_temp.uid('admin'))?&array['trialPoolUsd','trialSpentTodayUsd'],'i ile dziś wydały próby');
select throws_ok($$select public.get_system_admin_ai_costs(pg_temp.uid('paid'))$$,'42501',null,'klient nie');
select is((select (o->>'answers')::int from jsonb_array_elements(public.get_package_offers()) o where o->>'name'='T112 Komplet'),2000,'cennik podaje liczbę odpowiedzi');
select ok(not exists(select 1 from jsonb_array_elements(public.get_package_offers()) o where o?|array['aiBudgetUsd','budget']),'cennik nie zdradza kwot');
select * from finish();
rollback;
