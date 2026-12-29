-- Wyjątki skrzynki: prywatna rozmowa z Messengera (identyfikator osoby w obrębie strony, imię w etykiecie).
-- Tylko poszerza dozwolone rodzaje wpisów; istniejące wiersze, RLS i uprawnienia bez zmian.
alter table public.inbox_exclusions drop constraint inbox_exclusions_kind_check;
alter table public.inbox_exclusions add constraint inbox_exclusions_kind_check
  check (kind = any (array['email'::text, 'domain'::text, 'phone'::text, 'contact'::text, 'messenger'::text]));
