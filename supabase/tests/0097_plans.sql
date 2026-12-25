begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select plan(8);

insert into auth.users(id,email,encrypted_password) values('00000000-0000-4000-8000-000000000971','plans@example.test','');
insert into public.system_admin_packages(package_key,name,feature_keys,created_by,price_label,offer_description,listed,sort_order,active)
values('pgtap-plans','Test planów',array['settings','statistics','gmail','google_calendar','ai_generation','integrations','company_profile'],'00000000-0000-4000-8000-000000000971','49','Opis',true,900,true),
  ('pgtap-hidden','Ukryty',array['gmail','ai_generation'],'00000000-0000-4000-8000-000000000971','1','',false,901,true);
create temp table offer as select o.value as body from jsonb_array_elements(public.get_package_offers()) o where o.value->>'name'='Test planów';

select is((select count(*) from offer),1::bigint,'a listed plan is on the public price list');
select ok(not exists(select 1 from jsonb_array_elements(public.get_package_offers()) o where o.value->>'name'='Ukryty'),'an unlisted plan is not');
select ok((select jsonb_array_length(body->'features') from offer)>4,'one feature can have several short lines on the price list');
select ok(not exists(select 1 from offer,jsonb_array_elements_text(body->'features') f where f like '%;%' or btrim(f)='' or f<>btrim(f)),'lines are separate and clean');
select ok(not exists(select 1 from offer,jsonb_array_elements_text(body->'features') f where f in ('Profil firmy','Integracje','Ustawienia')),'things every plan has are not repeated');
select is((select body->'features'->>0 from offer),(select btrim(split_part(description,';',1)) from public.system_feature_flags where feature_key='google_calendar'),'the calendar opens the list');
-- Klucz do AI otwiera funkcja ai_generation, więc skrzynka bez niej nie odpisywałaby na nic.
select ok(not exists(select 1 from public.system_admin_packages where active and not is_trial and 'gmail'=any(feature_keys) and not 'ai_generation'=any(feature_keys)),'no plan sells the AI inbox without AI');
select ok(not has_function_privilege('anon','public.get_package_offers()','execute') and has_function_privilege('authenticated','public.get_package_offers()','execute'),'only the server and signed-in people read the price list directly');
select * from finish();
rollback;
