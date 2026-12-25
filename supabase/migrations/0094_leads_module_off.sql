-- Moduł Leady (szukanie firm w okolicy) znika z aplikacji: bez map Google wyniki były za słabe,
-- a warunki Google nie pozwalają zapisywać firm z map na własną listę.
-- Ta migracja tylko wyłącza funkcję i zdejmuje ją z pakietów, żeby cennik jej nie obiecywał.
-- Tabele public.leads i public.lead_searches razem z danymi zostają bez zmian; z wyłączoną funkcją
-- polityki RLS („leads_access”) nikomu ich nie pokazują.

update public.system_feature_flags
set enabled = false, description = 'Leady: moduł usunięty z aplikacji', updated_at = now()
where feature_key = 'leads';

update public.system_admin_packages
set feature_keys = array_remove(feature_keys, 'leads')
where 'leads' = any(feature_keys);
