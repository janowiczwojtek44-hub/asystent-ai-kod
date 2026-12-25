-- Trzy plany według tego, czego firma potrzebuje: sam kalendarz, kalendarz z asystentem AI, komplet.
-- Zmienia tylko cennik i opisy. Przypisane konta mają funkcje zapisane osobno, więc nikomu nic nie znika.

-- Jedna funkcja może mieć na cenniku kilka krótkich punktów, rozdzielonych średnikiem.
update public.system_feature_flags set updated_at=now(), description=case feature_key
  when 'google_calendar' then 'Kalendarz wizyt i grafik zespołu; Rezerwacje online ze zdjęciami i cenami; Przypomnienia dla klientów; Zaliczki przelewem z kodem QR; Karty klientów i prośby o opinie'
  when 'statistics' then 'Statystyki'
  when 'gmail' then 'Jedna skrzynka: e-mail, WhatsApp, Messenger, Instagram i komentarze'
  when 'ai_generation' then 'Odpowiedzi pisane przez AI'
  when 'ai_style' then 'Twój styl pisania'
  when 'ai_knowledge' then 'Baza wiedzy: ceny, godziny i zasady'
  when 'automations' then 'Nowe maile pobierane same'
  when 'quotes' then 'Cennik, który sam liczy wyceny; Oferty PDF z linkiem dla klienta'
  when 'social_publish' then 'Posty na Facebooka i Instagrama pisane z AI; Planowanie publikacji i galeria zdjęć'
  else description end
where feature_key in ('google_calendar','statistics','gmail','ai_generation','ai_style','ai_knowledge','automations','quotes','social_publish');

create or replace function public.get_package_offers()
returns jsonb language sql stable security definer set search_path=pg_catalog,public
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.package_id,'name',p.name,'price',p.price_label,'description',p.offer_description,
    'features',(select coalesce(jsonb_agg(line.body order by coalesce(array_position(array['google_calendar','gmail','ai_generation','ai_style','ai_knowledge','automations','quotes','social_publish','statistics'],f.feature_key),99),f.feature_key,line.position),'[]'::jsonb)
                from public.system_feature_flags f
                cross join lateral (select btrim(part) as body, position
                  from regexp_split_to_table(coalesce(nullif(btrim(f.description),''),f.feature_key),';') with ordinality as parts(part,position)) line
                where f.feature_key=any(p.feature_keys) and line.body<>''
                  and f.feature_key not in ('maintenance_mode','integrations','settings','company_profile'))
  ) order by p.sort_order, p.created_at),'[]'::jsonb)
  from public.system_admin_packages p where p.active and p.listed;
$function$;

-- Dotychczasowe pakiety zostają pod tymi samymi numerami, więc przypisania i wpłaty dalej do nich prowadzą.
-- AI w całej aplikacji otwiera ai_generation. Bez niej plan ze skrzynką nie odpisywałby na wiadomości.
update public.system_admin_packages set name='Asystent', price_label='49', sort_order=2,
  offer_description='Kalendarz i asystent AI, który odpisuje na wiadomości klientów.',
  feature_keys=array['ai_generation','ai_knowledge','ai_style','automations','company_profile','gmail','google_calendar','integrations','settings','statistics']
where name='Podstawowy' and not is_trial;
update public.system_admin_packages set name='Komplet', price_label='69', sort_order=3,
  offer_description='Do tego oferty liczone z cennika i posty w social mediach.',
  feature_keys=array['ai_generation','ai_knowledge','ai_style','automations','company_profile','gmail','google_calendar','integrations','quotes','settings','social_publish','statistics']
where name='Rozszerzony' and not is_trial;
insert into public.system_admin_packages(package_key,name,feature_keys,created_by,price_label,offer_description,listed,sort_order)
select 'calendar','Kalendarz',array['company_profile','google_calendar','integrations','settings','statistics'],p.created_by,'29',
  'Klienci umawiają się sami, a Ty masz gotowy plan dnia.',true,1
from public.system_admin_packages p where p.name='Asystent' and not p.is_trial
  -- Plan mógł już powstać w panelu administratora.
  and not exists(select 1 from public.system_admin_packages k where k.name='Kalendarz' and not k.is_trial)
order by p.created_at limit 1
on conflict (package_key) do nothing;
