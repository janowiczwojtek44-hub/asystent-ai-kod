-- Client-facing feature names (used on the "Plany" page and in the admin
-- package editor) and an offer list without the basics every plan includes.
update public.system_feature_flags set description = case feature_key
  when 'gmail' then 'Skrzynka odbiorcza: e-mail, Messenger i Instagram'
  when 'social_publish' then 'Social media: posty, harmonogram i odpowiedzi na komentarze'
  when 'ai_generation' then 'Generator postów i reklam z AI'
  when 'ai_style' then 'Styl i wiedza AI'
  when 'ai_knowledge' then 'Baza wiedzy AI'
  when 'automations' then 'Automatyczne sprawdzanie poczty'
  when 'autoreklama' then 'Autoreklama w grupach na Facebooku'
  when 'google_calendar' then 'Kalendarz Google'
  when 'statistics' then 'Statystyki'
  else description end
where feature_key in ('gmail','social_publish','ai_generation','ai_style','ai_knowledge','automations','autoreklama','google_calendar','statistics');

create or replace function public.get_package_offers()
returns jsonb language sql stable security definer set search_path=pg_catalog,public
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.package_id,'name',p.name,'price',p.price_label,'description',p.offer_description,
    'features',(select coalesce(jsonb_agg(coalesce(nullif(f.description,''),f.feature_key) order by f.feature_key),'[]'::jsonb)
                from public.system_feature_flags f where f.feature_key=any(p.feature_keys)
                  and f.feature_key not in ('maintenance_mode','integrations','settings','company_profile'))
  ) order by p.sort_order, p.created_at),'[]'::jsonb)
  from public.system_admin_packages p where p.active and p.listed;
$function$;
revoke all on function public.get_package_offers() from public,anon;
grant execute on function public.get_package_offers() to authenticated, service_role;
notify pgrst,'reload schema';
