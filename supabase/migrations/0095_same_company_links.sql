-- Druga linia obrony między firmami. Aplikacja sprawdza to wszystko sama, ale odtąd pilnuje tego też baza:
--   1. plik w galerii leży w katalogu swojej firmy,
--   2. oferta, jej historia i zaplanowana wiadomość wskazują tylko na wpisy tej samej firmy,
--   3. skrzynkę zmienia właściciel albo administrator firmy; pracownik ją czyta.
-- Nic nie znika: żaden wiersz nie jest zmieniany ani usuwany, a dostęp robi się tylko węższy.

-- 1. Galeria ----------------------------------------------------------------------------------------
alter table public.social_media_assets add constraint social_media_assets_storage_path_check
  check (starts_with(storage_path, organization_id::text || '/') and position('..' in storage_path) = 0 and char_length(storage_path) <= 400);

-- 2. Powiązania w obrębie jednej firmy ----------------------------------------------------------------
-- Zachowanie przy usuwaniu bez zmian: znika samo powiązanie, a historia oferty idzie razem z ofertą.
alter table public.quotes
  drop constraint quotes_inbox_case_id_fkey,
  add constraint quotes_inbox_case_id_fkey foreign key (organization_id, inbox_case_id) references public.inbox_cases(organization_id, id) on delete set null (inbox_case_id),
  drop constraint quotes_service_id_fkey,
  add constraint quotes_service_id_fkey foreign key (organization_id, service_id) references public.quote_services(organization_id, id) on delete set null (service_id);
alter table public.scheduled_messages
  drop constraint scheduled_messages_visit_id_fkey,
  add constraint scheduled_messages_visit_id_fkey foreign key (organization_id, visit_id) references public.visits(organization_id, id) on delete set null (visit_id);
alter table public.quote_events
  drop constraint quote_events_quote_id_fkey,
  add constraint quote_events_quote_id_fkey foreign key (organization_id, quote_id) references public.quotes(organization_id, id) on delete cascade;

create index quotes_inbox_case_idx on public.quotes(organization_id, inbox_case_id) where inbox_case_id is not null;
create index quotes_service_idx on public.quotes(organization_id, service_id) where service_id is not null;
create index scheduled_messages_org_visit_idx on public.scheduled_messages(organization_id, visit_id) where visit_id is not null;
create index quote_events_org_quote_idx on public.quote_events(organization_id, quote_id);

-- 3. Skrzynka ---------------------------------------------------------------------------------------
drop policy inbox_cases_tenant_member on public.inbox_cases;
create policy inbox_cases_member_read on public.inbox_cases for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy inbox_cases_manager_insert on public.inbox_cases for insert to authenticated
  with check (asystent_private.is_org_manager(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy inbox_cases_manager_update on public.inbox_cases for update to authenticated
  using (asystent_private.is_org_manager(organization_id) and asystent_private.organization_access_is_enabled(organization_id))
  with check (asystent_private.is_org_manager(organization_id) and asystent_private.organization_access_is_enabled(organization_id));

drop policy inbox_history_tenant_member_insert on public.inbox_case_history;
create policy inbox_history_manager_insert on public.inbox_case_history for insert to authenticated
  with check (asystent_private.is_org_manager(organization_id) and asystent_private.organization_access_is_enabled(organization_id) and actor_user_id = (select auth.uid()));
