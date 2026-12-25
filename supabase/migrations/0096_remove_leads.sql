-- Moduł Leady zniknął z aplikacji w 0094. Ta migracja, za wyraźną zgodą właściciela, usuwa po nim dane:
-- tabelę zapisanych firm i historię wyszukiwań (razem z ich politykami, indeksami i wyzwalaczem),
-- dwie funkcje, które służyły tylko im, oraz wpisy uprawnień z kluczem „leads”.
-- Bez „cascade”: gdyby coś jeszcze od nich zależało, migracja się zatrzyma, zamiast usunąć to po cichu.
-- Kategoria „lead” (potencjalny klient) w skrzynce to osobna rzecz i zostaje.

drop table public.lead_searches;
drop table public.leads;
drop function public.touch_leads_updated_at();
drop function asystent_private.leads_access(uuid);

-- Najpierw uprawnienia, bo wskazują na wpis funkcji.
delete from public.user_feature_overrides where feature_key = 'leads';
delete from public.organization_feature_entitlements where feature_key = 'leads';
delete from public.system_feature_flags where feature_key = 'leads';
