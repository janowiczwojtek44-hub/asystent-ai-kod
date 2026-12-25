-- Wizyty, klienci, rezerwacje online i przypomnienia.
--
-- Zasady:
--  * dane należą do firmy (organization_id), RLS włączone i wymuszone na każdej tabeli;
--  * czytać mogą członkowie firmy, zapisywać właściciel/administrator z aktywną funkcją „google_calendar”
--    (jest w obu płatnych pakietach i w okresie próbnym, więc nie przepisujemy pakietów);
--  * klient końcowy nie ma dostępu do tabel: strony publiczne czytają przez serwer, a rezerwacja
--    i zmiana terminu idą przez funkcje poniżej z blokadą na firmę (koniec z podwójną rezerwacją);
--  * przypomnienia trafiają do istniejącej kolejki scheduled_messages i wychodzą ze skrzynki firmy.
-- Migracja tylko dodaje tabele, kolumny i funkcje. Niczego nie usuwa.

update public.system_feature_flags
set description='Kalendarz wizyt, rezerwacje online i przypomnienia dla klientów'
where feature_key='google_calendar' and description='Kalendarz Google';

-- ---------------------------------------------------------------- Dostęp

-- Zapis: właściciel lub administrator firmy z aktywną funkcją. Nie rzuca wyjątku, więc nadaje się do RLS.
create function asystent_private.can_manage_visits(target_organization_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare member_role text; declare override_enabled boolean; declare entitled boolean;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then return false; end if;
  select m.role into member_role from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=auth.uid();
  if member_role is null or member_role not in ('owner','admin') then return false; end if;
  if not coalesce((select f.enabled from public.system_feature_flags f where f.feature_key='google_calendar'),false) then return false; end if;
  if exists(select 1 from public.system_admins a where a.user_id=auth.uid()) then return true; end if;
  select e.enabled into override_enabled from public.user_feature_overrides e
    where e.organization_id=target_organization_id and e.user_id=auth.uid() and e.feature_key='google_calendar'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if override_enabled is not null then return override_enabled; end if;
  select e.enabled into entitled from public.organization_feature_entitlements e
    where e.organization_id=target_organization_id and e.feature_key='google_calendar'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(entitled,false);
end
$function$;

-- Usuwanie własnych danych działa także po wygaśnięciu planu (dane należą do firmy).
create function asystent_private.is_org_manager(target_organization_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public
as $function$
  select asystent_private.is_org_member(target_organization_id) and exists(
    select 1 from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=(select auth.uid()) and m.role in ('owner','admin'));
$function$;

-- Czy firma ma aktywny kalendarz wizyt — dla zadań w tle i stron publicznych (bez zalogowanej osoby).
create function asystent_private.visits_enabled(target_organization_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare operator uuid; declare override_enabled boolean; declare entitled boolean;
begin
  if not asystent_private.organization_access_is_enabled(target_organization_id)
    or not coalesce((select f.enabled from public.system_feature_flags f where f.feature_key='google_calendar'),false) then return false; end if;
  select m.user_id into operator from public.organization_members m
    where m.organization_id=target_organization_id and m.role in ('owner','admin') order by m.created_at limit 1;
  if operator is null then return false; end if;
  if exists(select 1 from public.system_admins a where a.user_id=operator) then return true; end if;
  select e.enabled into override_enabled from public.user_feature_overrides e
    where e.organization_id=target_organization_id and e.user_id=operator and e.feature_key='google_calendar'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if override_enabled is not null then return override_enabled; end if;
  select e.enabled into entitled from public.organization_feature_entitlements e
    where e.organization_id=target_organization_id and e.feature_key='google_calendar'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(entitled,false);
end
$function$;

revoke all on function asystent_private.can_manage_visits(uuid), asystent_private.is_org_manager(uuid), asystent_private.visits_enabled(uuid) from public, anon;
grant execute on function asystent_private.can_manage_visits(uuid), asystent_private.is_org_manager(uuid) to authenticated, service_role;
revoke all on function asystent_private.visits_enabled(uuid) from authenticated;
grant execute on function asystent_private.visits_enabled(uuid) to service_role;

-- ---------------------------------------------------------------- Tabele

create table public.booking_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  trade text not null default '' check (char_length(trade) <= 40),
  mode text not null default 'visits' check (mode in ('visits','stays')),
  slug text unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  online_enabled boolean not null default false,
  intro text not null default '' check (char_length(intro) <= 600),
  rules text not null default '' check (char_length(rules) <= 1500),
  slot_step_min smallint not null default 30 check (slot_step_min in (5,10,15,20,30,60)),
  lead_time_min integer not null default 120 check (lead_time_min between 0 and 20160),
  horizon_days smallint not null default 30 check (horizon_days between 1 and 365),
  buffer_min smallint not null default 0 check (buffer_min between 0 and 180),
  break_start time,
  break_end time,
  closed_on_holidays boolean not null default true,
  auto_confirm boolean not null default true,
  choose_resource boolean not null default false,
  cancel_window_h smallint not null default 12 check (cancel_window_h between 0 and 336),
  checkin_time time not null default '15:00',
  checkout_time time not null default '11:00',
  min_nights smallint not null default 1 check (min_nights between 1 and 60),
  client_fields jsonb not null default '[]'::jsonb check (jsonb_typeof(client_fields)='array' and jsonb_array_length(client_fields) <= 6 and pg_column_size(client_fields) <= 4096),
  mail_channel text check (mail_channel in ('gmail','imap_email','other_email')),
  confirm_email boolean not null default true,
  remind_day boolean not null default true,
  remind_day_hour smallint not null default 17 check (remind_day_hour between 7 and 20),
  remind_soon boolean not null default false,
  remind_soon_min integer not null default 120 check (remind_soon_min between 30 and 720),
  ask_review boolean not null default false,
  recall boolean not null default false,
  notify_owner boolean not null default true,
  notify_email text not null default '' check (char_length(notify_email) <= 320),
  brief boolean not null default false,
  brief_hour smallint not null default 7 check (brief_hour between 5 and 11),
  brief_sent_on date,
  signature text not null default '' check (char_length(signature) <= 300),
  feed_version smallint not null default 1 check (feed_version between 1 and 30000),
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((break_start is null and break_end is null) or (break_start is not null and break_end is not null and break_start < break_end)),
  check (not online_enabled or slug is not null)
);

create table public.booking_resources (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null default 'person' check (kind in ('person','station','room')),
  name text not null check (char_length(btrim(name)) between 1 and 80),
  description text not null default '' check (char_length(description) <= 600),
  tone smallint not null default 0 check (tone between 0 and 7),
  capacity smallint not null default 1 check (capacity between 1 and 60),
  price_gr integer check (price_gr between 0 and 100000000),
  hours jsonb check (hours is null or (jsonb_typeof(hours)='object' and pg_column_size(hours) <= 2048)),
  online boolean not null default true,
  is_active boolean not null default true,
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index booking_resources_org_idx on public.booking_resources(organization_id, position, created_at);

create table public.booking_services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 400),
  prep_note text not null default '' check (char_length(prep_note) <= 500),
  duration_min integer not null default 60 check (duration_min between 5 and 1440),
  price_gr integer check (price_gr between 0 and 100000000),
  price_from boolean not null default false,
  capacity smallint not null default 1 check (capacity between 1 and 200),
  place text not null default 'onsite' check (place in ('onsite','client','remote')),
  resource_ids uuid[] not null default '{}' check (cardinality(resource_ids) <= 40),
  recall_days smallint check (recall_days between 7 and 730),
  -- Stałe godziny (np. zajęcia grupowe): [{"weekday":1,"time":"18:00"}]. Puste = dowolna wolna godzina.
  fixed_times jsonb not null default '[]'::jsonb check (jsonb_typeof(fixed_times)='array' and jsonb_array_length(fixed_times) <= 40),
  online boolean not null default true,
  tone smallint not null default 0 check (tone between 0 and 7),
  is_active boolean not null default true,
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index booking_services_org_idx on public.booking_services(organization_id, position, created_at);

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  phone text check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  email text check (char_length(email) between 5 and 320 and position('@' in email) > 1),
  address text not null default '' check (char_length(address) <= 300),
  notes text not null default '' check (char_length(notes) <= 2000),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object' and pg_column_size(details) <= 4096),
  source text not null default 'manual' check (source in ('manual','online','inbox','import')),
  reminders_off boolean not null default false,
  marketing_consent_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index clients_org_name_idx on public.clients(organization_id, lower(name));
create index clients_org_phone_idx on public.clients(organization_id, phone) where phone is not null;
create index clients_org_email_idx on public.clients(organization_id, lower(email)) where email is not null;

-- Klucz potrzebny, żeby wizyta mogła wskazać tylko ofertę tej samej firmy.
alter table public.quotes add constraint quotes_organization_id_id_key unique (organization_id, id);

create table public.visits (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null default 'visit' check (kind in ('visit','stay','block')),
  status text not null default 'booked' check (status in ('pending','booked','confirmed','done','no_show','cancelled')),
  client_id uuid,
  service_id uuid,
  resource_id uuid,
  title text not null default '' check (char_length(title) <= 160),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  people smallint check (people between 1 and 200),
  price_gr integer check (price_gr between 0 and 100000000),
  address text not null default '' check (char_length(address) <= 300),
  note text not null default '' check (char_length(note) <= 2000),
  client_note text not null default '' check (char_length(client_note) <= 1000),
  -- Dane podane w tej rezerwacji, gdy różnią się od kartoteki (rezerwacja online nigdy nie nadpisuje kartoteki).
  contact_name text check (char_length(contact_name) <= 120),
  contact_phone text check (contact_phone ~ '^\+[1-9][0-9]{7,14}$'),
  contact_email text check (char_length(contact_email) between 5 and 320 and position('@' in contact_email) > 1),
  source text not null default 'manual' check (source in ('manual','online','inbox','series')),
  series_id uuid,
  -- Co właściciel ma zauważyć: nowa rezerwacja, odwołanie albo zmiana terminu przez klienta.
  attention text check (attention in ('new','cancelled','moved')),
  wants_earlier boolean not null default false,
  confirmed_at timestamptz,
  moved_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by text check (cancelled_by in ('owner','client')),
  -- Kiedy wysłano daną wiadomość (e-mail albo SMS z telefonu właściciela).
  remind_day_at timestamptz,
  remind_soon_at timestamptz,
  review_at timestamptz,
  recall_at timestamptz,
  -- Skrót HMAC adresu sieciowego, tylko do limitu nadużyć. Sam adres nie jest zapisywany.
  request_hash text check (char_length(request_hash) <= 64),
  -- Skąd wzięła się wizyta: wiadomość ze Skrzynki albo przyjęta oferta.
  inbox_case_id uuid,
  quote_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, id),
  check (ends_at > starts_at and ends_at - starts_at <= interval '92 days'),
  foreign key (organization_id, client_id) references public.clients(organization_id, id) on delete set null (client_id),
  foreign key (organization_id, service_id) references public.booking_services(organization_id, id) on delete set null (service_id),
  foreign key (organization_id, resource_id) references public.booking_resources(organization_id, id) on delete set null (resource_id),
  foreign key (organization_id, inbox_case_id) references public.inbox_cases(organization_id, id) on delete set null (inbox_case_id),
  foreign key (organization_id, quote_id) references public.quotes(organization_id, id) on delete set null (quote_id)
);
create index visits_org_time_idx on public.visits(organization_id, starts_at);
create index visits_org_end_idx on public.visits(organization_id, ends_at);
create index visits_org_client_idx on public.visits(organization_id, client_id, starts_at desc) where client_id is not null;
create index visits_org_service_idx on public.visits(organization_id, service_id) where service_id is not null;
create index visits_org_resource_idx on public.visits(organization_id, resource_id, starts_at) where resource_id is not null;
create index visits_series_idx on public.visits(organization_id, series_id) where series_id is not null;
create index visits_attention_idx on public.visits(organization_id, updated_at desc) where attention is not null;
create index visits_case_idx on public.visits(organization_id, inbox_case_id) where inbox_case_id is not null;
create index visits_quote_idx on public.visits(organization_id, quote_id) where quote_id is not null;
create index visits_request_hash_idx on public.visits(organization_id, request_hash, created_at) where request_hash is not null;
create index visits_active_start_idx on public.visits(starts_at) where kind <> 'block' and status in ('booked','confirmed');
create index visits_done_end_idx on public.visits(ends_at) where kind <> 'block' and status='done';

alter table public.scheduled_messages
  -- message: napisana w Skrzynce, visit: do klienta w sprawie wizyty, notice: do właściciela (nowa rezerwacja, plan dnia)
  add column kind text not null default 'message' check (kind in ('message','visit','notice')),
  add column visit_id uuid references public.visits(id) on delete set null;
create index scheduled_messages_visit_idx on public.scheduled_messages(visit_id) where visit_id is not null;

-- ---------------------------------------------------------------- RLS i uprawnienia

alter table public.booking_settings enable row level security;
alter table public.booking_settings force row level security;
alter table public.booking_resources enable row level security;
alter table public.booking_resources force row level security;
alter table public.booking_services enable row level security;
alter table public.booking_services force row level security;
alter table public.clients enable row level security;
alter table public.clients force row level security;
alter table public.visits enable row level security;
alter table public.visits force row level security;

revoke all on public.booking_settings, public.booking_resources, public.booking_services, public.clients, public.visits from public, anon, authenticated;
grant select, insert, update, delete on public.booking_settings, public.booking_resources, public.booking_services, public.clients, public.visits to authenticated;
grant all on public.booking_settings, public.booking_resources, public.booking_services, public.clients, public.visits to service_role;

create policy booking_settings_read on public.booking_settings for select to authenticated using ((select asystent_private.is_org_member(organization_id)));
create policy booking_settings_insert on public.booking_settings for insert to authenticated with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_settings_update on public.booking_settings for update to authenticated using ((select asystent_private.can_manage_visits(organization_id))) with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_settings_delete on public.booking_settings for delete to authenticated using ((select asystent_private.is_org_manager(organization_id)));

create policy booking_resources_read on public.booking_resources for select to authenticated using ((select asystent_private.is_org_member(organization_id)));
create policy booking_resources_insert on public.booking_resources for insert to authenticated with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_resources_update on public.booking_resources for update to authenticated using ((select asystent_private.can_manage_visits(organization_id))) with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_resources_delete on public.booking_resources for delete to authenticated using ((select asystent_private.is_org_manager(organization_id)));

create policy booking_services_read on public.booking_services for select to authenticated using ((select asystent_private.is_org_member(organization_id)));
create policy booking_services_insert on public.booking_services for insert to authenticated with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_services_update on public.booking_services for update to authenticated using ((select asystent_private.can_manage_visits(organization_id))) with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_services_delete on public.booking_services for delete to authenticated using ((select asystent_private.is_org_manager(organization_id)));

create policy clients_read on public.clients for select to authenticated using ((select asystent_private.is_org_member(organization_id)));
create policy clients_insert on public.clients for insert to authenticated with check ((select asystent_private.can_manage_visits(organization_id)));
create policy clients_update on public.clients for update to authenticated using ((select asystent_private.can_manage_visits(organization_id))) with check ((select asystent_private.can_manage_visits(organization_id)));
create policy clients_delete on public.clients for delete to authenticated using ((select asystent_private.is_org_manager(organization_id)));

create policy visits_read on public.visits for select to authenticated using ((select asystent_private.is_org_member(organization_id)));
create policy visits_insert on public.visits for insert to authenticated with check ((select asystent_private.can_manage_visits(organization_id)));
create policy visits_update on public.visits for update to authenticated using ((select asystent_private.can_manage_visits(organization_id))) with check ((select asystent_private.can_manage_visits(organization_id)));
create policy visits_delete on public.visits for delete to authenticated using ((select asystent_private.is_org_manager(organization_id)));

-- ---------------------------------------------------------------- Wyzwalacze

create function asystent_private.touch_booking_updated_at() returns trigger language plpgsql set search_path=pg_catalog,public
as $$ begin new.updated_at := now(); return new; end $$;
create trigger booking_settings_touch before update on public.booking_settings for each row execute function asystent_private.touch_booking_updated_at();
create trigger booking_resources_touch before update on public.booking_resources for each row execute function asystent_private.touch_booking_updated_at();
create trigger booking_services_touch before update on public.booking_services for each row execute function asystent_private.touch_booking_updated_at();
create trigger clients_touch before update on public.clients for each row execute function asystent_private.touch_booking_updated_at();
create trigger visits_touch before update on public.visits for each row execute function asystent_private.touch_booking_updated_at();

-- Usunięcie klienta: jego wizyty zostają w historii (terminy, kwoty), ale bez danych osobowych,
-- a wiadomości wysłane do niego w sprawie wizyt znikają razem z nim.
create function asystent_private.forget_client_in_visits() returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  delete from public.scheduled_messages m using public.visits v
  where m.visit_id=v.id and m.kind<>'message' and v.organization_id=old.organization_id and v.client_id=old.id;
  update public.visits set contact_name=null, contact_phone=null, contact_email=null, client_note='', note='', address='', wants_earlier=false
  where organization_id=old.organization_id and client_id=old.id;
  return old;
end
$function$;
create trigger clients_forget_visits before delete on public.clients for each row execute function asystent_private.forget_client_in_visits();

-- Odwołana, przeniesiona albo usunięta wizyta: niewysłane jeszcze wiadomości do klienta mówią o terminie, którego już nie ma.
-- Aplikacja układa wiadomość o zmianie dopiero po zapisaniu wizyty, więc ta nowa zostaje w kolejce.
create function asystent_private.drop_outdated_visit_messages() returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  delete from public.scheduled_messages where visit_id=old.id and kind='visit' and status='scheduled';
  return case when tg_op='DELETE' then old else new end;
end
$function$;
create trigger visits_drop_messages before delete on public.visits for each row execute function asystent_private.drop_outdated_visit_messages();
create trigger visits_drop_messages_on_change before update of status, starts_at on public.visits for each row
  when ((new.status='cancelled' and old.status<>'cancelled') or new.starts_at<>old.starts_at) execute function asystent_private.drop_outdated_visit_messages();
revoke all on function asystent_private.touch_booking_updated_at(), asystent_private.forget_client_in_visits(), asystent_private.drop_outdated_visit_messages() from public, anon, authenticated;

-- ---------------------------------------------------------------- Wolny termin i rezerwacja

/*
 Czy termin jest wolny i która osoba/stanowisko go przyjmie. Te same reguły liczy biblioteka
 src/lib/booking/slots.mjs przy pokazywaniu godzin; tu zapada ostateczna decyzja.
  * blokada całej firmy (kind='block' bez osoby) zamyka termin zawsze;
  * zajęcia grupowe: ta sama usługa z tym samym początkiem dzieli miejsca (seats); drugą grupę może otworzyć tylko właściciel;
  * bez osób/stanowisk w firmie każda inna wizyta w tym czasie zamyka termin;
  * z osobami: potrzebna jest jedna wolna ponad liczbę wizyt bez przypisanej osoby.
*/
create function asystent_private.find_visit_slot(
  target_organization_id uuid, target_service_id uuid, candidates uuid[], from_at timestamptz, to_at timestamptz,
  buffer_minutes integer, seats integer, party integer, ignore_visit_id uuid, out available boolean, out resource uuid)
language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare gap interval := make_interval(mins => greatest(0, coalesce(buffer_minutes,0)));
declare grp record; declare unassigned integer; declare free uuid[];
begin
  available := false; resource := null;
  if exists(select 1 from public.visits v where v.organization_id=target_organization_id and v.kind='block' and v.resource_id is null
      and v.status<>'cancelled' and v.starts_at<to_at and v.ends_at>from_at and v.id is distinct from ignore_visit_id) then return; end if;

  if coalesce(seats,1) > 1 and target_service_id is not null then
    for grp in
      select v.resource_id as rid, sum(coalesce(v.people,1)) as used from public.visits v
      where v.organization_id=target_organization_id and v.service_id=target_service_id and v.starts_at=from_at
        and v.status in ('pending','booked','confirmed','done') and v.id is distinct from ignore_visit_id
      group by v.resource_id
    loop
      if grp.used + coalesce(party,1) <= seats then available := true; resource := grp.rid; return; end if;
    end loop;
    -- Grupa na tę godzinę już jest i nie ma w niej miejsca: nie otwieramy sami drugiej.
    if found then return; end if;
    if coalesce(party,1) > seats then return; end if;
  end if;

  if coalesce(cardinality(candidates),0) = 0 then
    available := not exists(select 1 from public.visits v where v.organization_id=target_organization_id
      and v.status in ('pending','booked','confirmed','done') and v.id is distinct from ignore_visit_id
      and v.starts_at < to_at + (case when v.kind='block' then interval '0' else gap end)
      and v.ends_at > from_at - (case when v.kind='block' then interval '0' else gap end));
    return;
  end if;

  select coalesce(array_agg(c.id order by c.ord),'{}') into free
  from unnest(candidates) with ordinality as c(id,ord)
  where exists(select 1 from public.booking_resources r where r.organization_id=target_organization_id and r.id=c.id and r.is_active)
    and not exists(select 1 from public.visits v where v.organization_id=target_organization_id and v.resource_id=c.id
      and v.status in ('pending','booked','confirmed','done') and v.id is distinct from ignore_visit_id
      and v.starts_at < to_at + (case when v.kind='block' then interval '0' else gap end)
      and v.ends_at > from_at - (case when v.kind='block' then interval '0' else gap end));

  select count(*) into unassigned from (
    select distinct coalesce(case when s.capacity>1 then v.service_id::text||v.starts_at::text end, v.id::text)
    from public.visits v left join public.booking_services s on s.organization_id=v.organization_id and s.id=v.service_id
    where v.organization_id=target_organization_id and v.resource_id is null and v.kind<>'block'
      and v.status in ('pending','booked','confirmed','done') and v.id is distinct from ignore_visit_id
      and v.starts_at < to_at + gap and v.ends_at > from_at - gap) loose;

  if cardinality(free) > unassigned then available := true; resource := free[1]; end if;
end
$function$;
revoke all on function asystent_private.find_visit_slot(uuid,uuid,uuid[],timestamptz,timestamptz,integer,integer,integer,uuid) from public, anon, authenticated;
grant execute on function asystent_private.find_visit_slot(uuid,uuid,uuid[],timestamptz,timestamptz,integer,integer,integer,uuid) to service_role;

/*
 Rezerwacja ze strony publicznej. Tylko serwer. Godziny otwarcia i wyprzedzenie sprawdza serwer
 tuż przed wywołaniem; tu pod blokadą sprawdzamy zajętość i limity nadużyć.
 Kartoteka: znany telefon/e-mail łączymy z istniejącym klientem, ale NIE zmieniamy jego danych.
*/
create function public.book_visit_online(target_organization_id uuid, booking jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare cfg public.booking_settings; declare svc public.booking_services; declare slot record; declare known public.clients;
declare from_at timestamptz := (booking->>'starts_at')::timestamptz; declare to_at timestamptz := (booking->>'ends_at')::timestamptz;
declare candidates uuid[] := coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(booking->'candidates','[]'::jsonb))),'{}');
declare who text := btrim(booking->>'name'); declare tel text := nullif(booking->>'phone',''); declare mail text := nullif(lower(btrim(booking->>'email')),'');
declare consent boolean := coalesce((booking->>'marketing')::boolean,false); declare hash text := nullif(booking->>'request_hash','');
declare booking_kind text := coalesce(booking->>'kind','visit'); declare new_id uuid; declare new_status text; declare same_person boolean;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if booking_kind not in ('visit','stay') or from_at is null or to_at is null or to_at<=from_at or who is null or who='' or (tel is null and mail is null) then
    return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into cfg from public.booking_settings where organization_id=target_organization_id;
  if cfg.organization_id is null or not cfg.online_enabled or not asystent_private.visits_enabled(target_organization_id) then
    return jsonb_build_object('ok',false,'code','offline'); end if;
  if nullif(booking->>'service_id','') is not null then
    select * into svc from public.booking_services where organization_id=target_organization_id and id=(booking->>'service_id')::uuid and is_active and online;
    if svc.id is null then return jsonb_build_object('ok',false,'code','service_unavailable'); end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('visits:'||target_organization_id::text,0));

  if from_at < now() or from_at > now() + make_interval(days => cfg.horizon_days + 1) then return jsonb_build_object('ok',false,'code','out_of_range'); end if;
  if hash is not null and (select count(*) from public.visits v where v.organization_id=target_organization_id and v.request_hash=hash and v.created_at>now()-interval '24 hours') >= 10 then
    return jsonb_build_object('ok',false,'code','too_many'); end if;
  if (select count(*) from public.visits v where v.organization_id=target_organization_id and v.source='online' and v.created_at>now()-interval '1 hour') >= 40 then
    return jsonb_build_object('ok',false,'code','too_many'); end if;
  if (select count(*) from public.visits v left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      where v.organization_id=target_organization_id and v.source='online' and v.starts_at>now() and v.status in ('pending','booked','confirmed')
        and ((tel is not null and coalesce(v.contact_phone,c.phone)=tel) or (mail is not null and lower(coalesce(v.contact_email,c.email))=mail))) >= 6 then
    return jsonb_build_object('ok',false,'code','too_many_active'); end if;

  select f.available, f.resource into slot from asystent_private.find_visit_slot(target_organization_id, svc.id, candidates, from_at, to_at,
    case when booking_kind='stay' then 0 else cfg.buffer_min end, coalesce(svc.capacity,1), coalesce((booking->>'people')::integer,1), null) f;
  if not coalesce(slot.available,false) then return jsonb_build_object('ok',false,'code','slot_taken'); end if;

  if tel is not null then select * into known from public.clients c where c.organization_id=target_organization_id and c.phone=tel order by c.created_at limit 1; end if;
  if known.id is null and mail is not null then
    select * into known from public.clients c where c.organization_id=target_organization_id and lower(c.email)=mail order by c.created_at limit 1; end if;
  same_person := known.id is not null and lower(btrim(known.name))=lower(who);
  if known.id is null then
    insert into public.clients(organization_id,name,phone,email,address,details,source,marketing_consent_at)
    values(target_organization_id,left(who,120),tel,mail,left(coalesce(booking->>'address',''),300),
      case when jsonb_typeof(booking->'details')='object' then booking->'details' else '{}'::jsonb end,'online',case when consent then now() end)
    returning * into known;
  elsif consent and known.marketing_consent_at is null and mail is not null and lower(known.email)=mail then
    update public.clients set marketing_consent_at=now() where id=known.id;
  end if;

  new_status := case when cfg.auto_confirm then 'booked' else 'pending' end;
  insert into public.visits(organization_id,kind,status,client_id,service_id,resource_id,title,starts_at,ends_at,people,price_gr,address,client_note,
    contact_name,contact_phone,contact_email,source,attention,wants_earlier,request_hash)
  values(target_organization_id,booking_kind,new_status,known.id,svc.id,slot.resource,left(coalesce(booking->>'title',svc.name,''),160),from_at,to_at,
    nullif(booking->>'people','')::smallint,nullif(booking->>'price_gr','')::integer,left(coalesce(booking->>'address',''),300),left(coalesce(booking->>'client_note',''),1000),
    case when same_person or lower(btrim(known.name))=lower(who) then null else left(who,120) end,
    case when tel is distinct from known.phone then tel end,
    case when mail is distinct from lower(known.email) then mail end,
    'online','new',coalesce((booking->>'wants_earlier')::boolean,false),hash)
  returning id into new_id;
  return jsonb_build_object('ok',true,'id',new_id,'status',new_status,'resource_id',slot.resource);
end
$function$;

/* Zmiana terminu przez klienta (link z wiadomości). Tylko serwer; reguły zajętości jak przy rezerwacji. */
create function public.move_visit_online(target_visit_id uuid, new_starts_at timestamptz, new_ends_at timestamptz, candidates uuid[])
returns jsonb language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare item public.visits; declare cfg public.booking_settings; declare seats integer; declare slot record; declare new_status text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  select * into item from public.visits where id=target_visit_id;
  if item.id is null or item.kind='block' then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if not asystent_private.visits_enabled(item.organization_id) then return jsonb_build_object('ok',false,'code','offline'); end if;
  perform pg_advisory_xact_lock(hashtextextended('visits:'||item.organization_id::text,0));
  select * into item from public.visits where id=target_visit_id for update;
  if item.status not in ('pending','booked','confirmed') or item.starts_at<=now() then return jsonb_build_object('ok',false,'code','closed'); end if;
  if new_starts_at is null or new_ends_at is null or new_ends_at<=new_starts_at or new_starts_at<now() then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into cfg from public.booking_settings where organization_id=item.organization_id;
  select s.capacity into seats from public.booking_services s where s.organization_id=item.organization_id and s.id=item.service_id;
  select f.available, f.resource into slot from asystent_private.find_visit_slot(item.organization_id, item.service_id, coalesce(candidates,'{}'), new_starts_at, new_ends_at,
    case when item.kind='stay' then 0 else coalesce(cfg.buffer_min,0) end, coalesce(seats,1), coalesce(item.people,1)::integer, item.id) f;
  if not coalesce(slot.available,false) then return jsonb_build_object('ok',false,'code','slot_taken'); end if;
  new_status := case when item.status='pending' or not coalesce(cfg.auto_confirm,true) then 'pending' else 'booked' end;
  update public.visits set starts_at=new_starts_at, ends_at=new_ends_at, resource_id=slot.resource, status=new_status, moved_at=now(), attention='moved',
    confirmed_at=null, remind_day_at=null, remind_soon_at=null where id=item.id;
  return jsonb_build_object('ok',true,'status',new_status,'previous_starts_at',item.starts_at);
end
$function$;

revoke all on function public.book_visit_online(uuid,jsonb), public.move_visit_online(uuid,timestamptz,timestamptz,uuid[]) from public, anon, authenticated;
grant execute on function public.book_visit_online(uuid,jsonb), public.move_visit_online(uuid,timestamptz,timestamptz,uuid[]) to service_role;

-- ---------------------------------------------------------------- Wiadomości o wizytach

-- Skrzynka, z której wychodzą wiadomości: wybrana w ustawieniach albo pierwsza połączona.
create function asystent_private.company_mailbox(target_organization_id uuid, preferred text)
returns text language sql stable security definer set search_path=pg_catalog,public
as $function$
  select box.channel from (
    select case i.provider when 'google_gmail' then 'gmail' when 'imap_mail' then 'imap_email' else 'other_email' end as channel
    from public.organization_integrations i
    where i.organization_id=target_organization_id and i.connection_status='connected' and i.provider in ('google_gmail','imap_mail','microsoft_outlook')
  ) box
  order by (box.channel is not distinct from preferred) desc, case box.channel when 'gmail' then 1 when 'imap_email' then 2 else 3 end limit 1;
$function$;

-- Moment wysłania przypomnienia dzień wcześniej: podana godzina czasu polskiego dnia poprzedzającego wizytę.
create function asystent_private.day_before_at(visit_start timestamptz, send_hour integer)
returns timestamptz language sql stable set search_path=pg_catalog
as $function$
  select (((visit_start at time zone 'Europe/Warsaw')::date - 1) + make_time(send_hour,0,0)) at time zone 'Europe/Warsaw';
$function$;

-- Wszystko, czego serwer potrzebuje do napisania wiadomości o wizycie, w jednym obiekcie (jedno zapytanie na takt).
create function asystent_private.visit_message(item public.visits, message_type text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public
as $function$
  select jsonb_build_object(
    'type',message_type,'organization_id',item.organization_id,'visit_id',item.id,
    'actor',(select m.user_id from public.organization_members m where m.organization_id=item.organization_id and m.role in ('owner','admin') order by m.created_at limit 1),
    'channel',asystent_private.company_mailbox(item.organization_id,s.mail_channel),
    'to',coalesce(item.contact_email,c.email),
    'visit',jsonb_build_object('kind',item.kind,'status',item.status,'title',item.title,'startsAt',item.starts_at,'endsAt',item.ends_at,'people',item.people,
      'priceGr',item.price_gr,'priceFrom',coalesce(sv.price_from and sv.price_gr is not distinct from item.price_gr,false),'address',item.address,'clientName',coalesce(item.contact_name,c.name),'place',sv.place,'prepNote',coalesce(sv.prep_note,''),'resource',r.name,'resourceKind',r.kind),
    'settings',jsonb_build_object('trade',s.trade,'slug',case when s.online_enabled then s.slug end,'cancelWindowH',s.cancel_window_h,'signature',s.signature,'rules',s.rules),
    'business',jsonb_build_object('name',p.business_name,'address',p.address,'phone',p.phone,'reviewUrl',p.google_review_url))
  from public.booking_settings s
  left join public.clients c on c.organization_id=item.organization_id and c.id=item.client_id
  left join public.booking_services sv on sv.organization_id=item.organization_id and sv.id=item.service_id
  left join public.booking_resources r on r.organization_id=item.organization_id and r.id=item.resource_id
  left join public.business_profiles p on p.organization_id=item.organization_id
  where s.organization_id=item.organization_id;
$function$;
revoke all on function asystent_private.company_mailbox(uuid,text), asystent_private.day_before_at(timestamptz,integer), asystent_private.visit_message(public.visits,text) from public, anon, authenticated;
grant execute on function asystent_private.company_mailbox(uuid,text), asystent_private.day_before_at(timestamptz,integer), asystent_private.visit_message(public.visits,text) to service_role;

/*
 Należne wiadomości o wizytach. Wywoływane co minutę przez serwer; wiersz oznaczamy w tej samej
 transakcji, więc dwa równoległe takty nie wyślą tego samego dwa razy. Zwraca najwyżej batch_size.
 Do klientów piszemy tylko między 7:00 a 21:00 czasu polskiego.
 Przy okazji rano zamyka wczorajsze wizyty jako „odbyły się” (właściciel ma cały wieczór na „nie przyszedł”).
*/
create function public.claim_visit_messages(batch_size integer default 6)
returns setof jsonb language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare lim integer := greatest(1,least(coalesce(batch_size,6),20)); declare taken integer;
declare local_now timestamp := now() at time zone 'Europe/Warsaw'; declare local_hour integer := extract(hour from now() at time zone 'Europe/Warsaw');
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;

  if local_hour >= 8 then
    update public.visits v set status='done'
    where v.id in (select w.id from public.visits w where w.kind<>'block' and w.status in ('booked','confirmed')
      and w.ends_at < (local_now::date)::timestamp at time zone 'Europe/Warsaw' and w.ends_at > now()-interval '14 days' limit 200 for update skip locked);
  end if;

  -- 1. Krótko przed wizytą.
  return query with picked as (
    select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
      left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
    where v.kind<>'block' and v.status in ('booked','confirmed') and s.remind_soon and v.remind_soon_at is null
      and v.starts_at > now()+interval '15 minutes' and v.starts_at < now()+interval '13 hours' and v.starts_at <= now()+make_interval(mins => s.remind_soon_min)
      and coalesce(v.moved_at,v.created_at) < v.starts_at-make_interval(mins => s.remind_soon_min+60)
      and local_hour between 7 and 20 and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false)
      and asystent_private.company_mailbox(v.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(v.organization_id)
    order by v.starts_at limit lim for update of v skip locked
  ), marked as (update public.visits v set remind_soon_at=now() from picked where v.id=picked.id returning v.*)
  select asystent_private.visit_message(m::public.visits,'remind_soon') from marked m;
  get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;

  -- 2. Dzień wcześniej, o godzinie wybranej przez firmę.
  return query with picked as (
    select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
      left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
    where v.kind<>'block' and v.status in ('booked','confirmed') and s.remind_day and v.remind_day_at is null
      and v.starts_at > now()+interval '90 minutes' and v.starts_at < now()+interval '48 hours'
      and now() >= asystent_private.day_before_at(v.starts_at,s.remind_day_hour)
      and coalesce(v.moved_at,v.created_at) < asystent_private.day_before_at(v.starts_at,s.remind_day_hour)-interval '1 hour'
      and local_hour between 7 and 20 and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false)
      and asystent_private.company_mailbox(v.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(v.organization_id)
    order by v.starts_at limit lim for update of v skip locked
  ), marked as (update public.visits v set remind_day_at=now() from picked where v.id=picked.id returning v.*)
  select asystent_private.visit_message(m::public.visits,'remind_day') from marked m;
  get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;

  -- 3. Poranny plan dnia dla właściciela.
  return query with picked as (
    select s.organization_id from public.booking_settings s
    where s.brief and local_hour >= s.brief_hour and local_hour < s.brief_hour+3 and s.brief_sent_on is distinct from local_now::date
      and asystent_private.company_mailbox(s.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(s.organization_id)
    order by s.organization_id limit lim for update of s skip locked
  ), marked as (update public.booking_settings s set brief_sent_on=local_now::date from picked where s.organization_id=picked.organization_id returning s.*)
  select jsonb_build_object('type','brief','organization_id',m.organization_id,
    'actor',(select o.user_id from public.organization_members o where o.organization_id=m.organization_id and o.role in ('owner','admin') order by o.created_at limit 1),
    'channel',asystent_private.company_mailbox(m.organization_id,m.mail_channel),'to',nullif(m.notify_email,''),'trade',m.trade,'fields',m.client_fields,
    'business',jsonb_build_object('name',p.business_name,'email',p.business_email),
    'visits',coalesce((select jsonb_agg(jsonb_build_object('startsAt',v.starts_at,'endsAt',v.ends_at,'title',v.title,'kind',v.kind,'status',v.status,
        'clientName',coalesce(v.contact_name,c.name),'clientPhone',coalesce(v.contact_phone,c.phone),'address',v.address,
        'people',v.people,'details',coalesce(c.details,'{}'::jsonb),'clientNote',v.client_note) order by v.starts_at)
      from public.visits v left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      where v.organization_id=m.organization_id and v.kind<>'block' and v.status in ('pending','booked','confirmed')
        and v.starts_at >= (local_now::date)::timestamp at time zone 'Europe/Warsaw' and v.starts_at < (local_now::date+1)::timestamp at time zone 'Europe/Warsaw'),'[]'::jsonb))
  from marked m left join public.business_profiles p on p.organization_id=m.organization_id;
  get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;

  -- 4. Prośba o opinię: tylko za zgodą klienta, raz na pół roku, w dzień.
  if local_hour between 9 and 19 then
    return query with picked as (
      select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
        join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
        join public.business_profiles p on p.organization_id=v.organization_id
      where v.kind<>'block' and v.status='done' and s.ask_review and v.review_at is null and v.ends_at > now()-interval '4 days' and v.ends_at < now()-interval '2 hours'
        and c.marketing_consent_at is not null and c.email is not null and coalesce(p.google_review_url,'')<>''
        and not exists(select 1 from public.visits w where w.organization_id=v.organization_id and w.client_id=v.client_id and w.review_at > now()-interval '180 days')
        -- Kilka wizyt jednego klienta tego samego dnia to jedna prośba: po ostatniej z nich.
        and not exists(select 1 from public.visits w where w.organization_id=v.organization_id and w.client_id=v.client_id and w.kind<>'block' and w.status='done' and (w.ends_at,w.id) > (v.ends_at,v.id))
        and asystent_private.company_mailbox(v.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(v.organization_id)
      order by v.ends_at limit lim for update of v skip locked
    ), marked as (update public.visits v set review_at=now() from picked where v.id=picked.id returning v.*)
    select asystent_private.visit_message(m::public.visits,'review') from marked m;
    get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;

    -- 5. „Czas na kolejną wizytę”: za zgodą, gdy klient nie ma już umówionego terminu.
    return query with picked as (
      select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
        join public.booking_services sv on sv.organization_id=v.organization_id and sv.id=v.service_id
        join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      where v.kind='visit' and v.status='done' and s.recall and sv.recall_days is not null and v.recall_at is null
        and v.ends_at < now()-make_interval(days => sv.recall_days) and v.ends_at > now()-make_interval(days => sv.recall_days+14)
        and c.marketing_consent_at is not null and c.email is not null
        and not exists(select 1 from public.visits w where w.organization_id=v.organization_id and w.client_id=v.client_id and w.id<>v.id
          and (((w.starts_at,w.id) > (v.starts_at,v.id) and w.status in ('pending','booked','confirmed','done')) or w.recall_at > now()-interval '21 days'))
        and asystent_private.company_mailbox(v.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(v.organization_id)
      order by v.ends_at limit lim for update of v skip locked
    ), marked as (update public.visits v set recall_at=now() from picked where v.id=picked.id returning v.*)
    select asystent_private.visit_message(m::public.visits,'recall') from marked m;
  end if;
end
$function$;
revoke all on function public.claim_visit_messages(integer) from public, anon, authenticated;
grant execute on function public.claim_visit_messages(integer) to service_role;

-- Dane do wiadomości o jednej wizycie (potwierdzenie, zmiana, odwołanie) — wywołuje serwer po zapisie.
create function public.get_visit_message(target_visit_id uuid, message_type text)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare item public.visits;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  select * into item from public.visits where id=target_visit_id;
  if item.id is null then return null; end if;
  return asystent_private.visit_message(item,message_type);
end
$function$;
revoke all on function public.get_visit_message(uuid,text) from public, anon, authenticated;
grant execute on function public.get_visit_message(uuid,text) to service_role;

-- Czy strona rezerwacji firmy działa (plan aktywny). Tylko serwer.
create function public.visits_feature_enabled(target_organization_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  return asystent_private.visits_enabled(target_organization_id);
end
$function$;
revoke all on function public.visits_feature_enabled(uuid) from public, anon, authenticated;
grant execute on function public.visits_feature_enabled(uuid) to service_role;

-- ---------------------------------------------------------------- Zestawienia dla właściciela

-- Lista klientów z ostatnią i najbliższą wizytą. RLS tabel obowiązuje osobę, która pyta (security_invoker).
create view public.clients_overview with (security_invoker=true) as
select c.id, c.organization_id, c.name, c.phone, c.email, c.source, c.reminders_off, c.marketing_consent_at, c.created_at,
  coalesce(h.done_count,0)::integer as visits_count, coalesce(h.no_show_count,0)::integer as no_shows,
  h.last_at, h.next_at, coalesce(h.revenue_gr,0)::bigint as revenue_gr
from public.clients c left join lateral (
  select count(*) filter (where v.status='done') as done_count,
    count(*) filter (where v.status='no_show') as no_show_count,
    max(v.starts_at) filter (where v.starts_at<now() and v.status in ('booked','confirmed','done')) as last_at,
    min(v.starts_at) filter (where v.starts_at>=now() and v.status in ('pending','booked','confirmed')) as next_at,
    sum(v.price_gr) filter (where v.status='done') as revenue_gr
  from public.visits v where v.organization_id=c.organization_id and v.client_id=c.id
) h on true;
revoke all on public.clients_overview from public, anon, authenticated;
grant select on public.clients_overview to authenticated, service_role;

-- Liczby do Statystyk za wybrany okres. Działa z uprawnieniami osoby pytającej.
create function public.visits_summary(target_organization_id uuid, from_at timestamptz, to_at timestamptz)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  with base as (
    -- Wizyta, która się skończyła i nie ma innego oznaczenia, liczy się jako odbyta (rano robi to samo zadanie w tle).
    select case when v.status in ('booked','confirmed') and v.ends_at<=now() then 'done' else v.status end as status, v.price_gr, v.client_id, extract(isodow from v.starts_at at time zone 'Europe/Warsaw')::integer as weekday,
      coalesce(s.name,case when v.kind='stay' then r.name end,nullif(v.title,''),'Inne') as service
    from public.visits v left join public.booking_services s on s.organization_id=v.organization_id and s.id=v.service_id
      left join public.booking_resources r on r.organization_id=v.organization_id and r.id=v.resource_id
    where v.organization_id=target_organization_id and v.kind<>'block' and v.starts_at>=from_at and v.starts_at<to_at
  ), online as (
    select extract(hour from v.created_at at time zone 'Europe/Warsaw')::integer as hour, not exists(select 1 from public.business_hours b where b.organization_id=v.organization_id and b.is_open
        and b.weekday=extract(isodow from v.created_at at time zone 'Europe/Warsaw')::integer
        and (v.created_at at time zone 'Europe/Warsaw')::time between b.opens_at and b.closes_at) as after_hours
    from public.visits v where v.organization_id=target_organization_id and v.source='online' and v.created_at>=from_at and v.created_at<to_at
  )
  select jsonb_build_object(
    'total',(select count(*) from base where status<>'cancelled'),
    'done',(select count(*) from base where status='done'),
    'no_show',(select count(*) from base where status='no_show'),
    'cancelled',(select count(*) from base where status='cancelled'),
    'revenue_gr',(select coalesce(sum(price_gr),0) from base where status='done'),
    'online',(select count(*) from online),
    'after_hours',(select count(*) from online where after_hours),
    -- O której klienci się zapisują: wszystkie rezerwacje online i osobno te spoza godzin otwarcia.
    'online_hours',(select jsonb_agg(jsonb_build_array(coalesce(c.n,0),coalesce(c.late,0)) order by h) from generate_series(0,23) h left join (select hour, count(*) as n, count(*) filter (where after_hours) as late from online group by hour) c on c.hour=h),
    'clients',(select count(distinct client_id) from base where status='done'),
    -- Klienci, którzy byli więcej niż raz (licząc także wizyty sprzed tego okresu).
    'returning',(select count(*) from (select distinct client_id from base where status='done' and client_id is not null) c
      where (select count(*) from (select 1 from public.visits v where v.organization_id=target_organization_id and v.client_id=c.client_id and v.kind<>'block' and v.status in ('booked','confirmed','done') and v.ends_at<=now() and v.starts_at<to_at limit 2) twice)=2),
    'new_clients',(select count(*) from public.clients c where c.organization_id=target_organization_id and c.source<>'import' and c.created_at>=from_at and c.created_at<to_at),
    'messages',(select count(*) from public.scheduled_messages m where m.organization_id=target_organization_id and m.kind='visit' and m.status='sent' and m.sent_at>=from_at and m.sent_at<to_at),
    'services',(select coalesce(jsonb_agg(jsonb_build_object('name',t.service,'count',t.n,'revenue_gr',t.total) order by t.n desc, t.service),'[]'::jsonb)
      from (select service, count(*) as n, coalesce(sum(price_gr) filter (where status='done'),0) as total from base where status<>'cancelled' group by service order by count(*) desc, service limit 6) t),
    'weekdays',(select jsonb_agg(coalesce(c.n,0) order by d) from generate_series(1,7) d left join (select weekday, count(*) as n from base where status<>'cancelled' group by weekday) c on c.weekday=d));
$function$;
revoke all on function public.visits_summary(uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.visits_summary(uuid,timestamptz,timestamptz) to authenticated, service_role;

-- Ile pracy asystent zrobił za właściciela. Z tych liczb szacujemy zaoszczędzony czas (Start i Statystyki).
create function public.assistant_work(target_organization_id uuid, from_at timestamptz, to_at timestamptz)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  select jsonb_build_object(
    'classified',count(*) filter (where h.event_type='classified'),
    'reply_drafted',count(*) filter (where h.event_type='reply_drafted'),
    'auto_sent',count(*) filter (where h.event_type='reply_sent' and h.details @> '{"automated":true}'::jsonb),
    'booked_online',(select count(*) from public.visits v where v.organization_id=target_organization_id and v.source='online' and v.created_at>=from_at and v.created_at<to_at),
    'visit_messages',(select count(*) from public.scheduled_messages m where m.organization_id=target_organization_id and m.kind='visit' and m.status='sent' and m.sent_at>=from_at and m.sent_at<to_at))
  from public.inbox_case_history h
  where h.organization_id=target_organization_id and h.created_at>=from_at and h.created_at<to_at and h.event_type in ('classified','reply_drafted','reply_sent');
$function$;
revoke all on function public.assistant_work(uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.assistant_work(uuid,timestamptz,timestamptz) to authenticated, service_role;

-- Dzień firmy na ekranie Start: wizyty, sprawy z kalendarza i ślady pracy asystenta co pół godziny.
-- Jedno zapytanie zamiast kilkunastu; obowiązuje RLS osoby, która pyta.
create index inbox_case_history_org_created_idx on public.inbox_case_history(organization_id, created_at);
create function public.day_overview(target_organization_id uuid, target_day date)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  with t as (
    select target_day::timestamp at time zone 'Europe/Warsaw' as from_at, (target_day+1)::timestamp at time zone 'Europe/Warsaw' as to_at, (target_day+2)::timestamp at time zone 'Europe/Warsaw' as next_at
  ), list as (
    select v.id, v.kind, v.status, v.title, v.starts_at, v.ends_at, v.people, v.address, v.attention, v.wants_earlier, coalesce(v.contact_name,c.name,'') as who,
      coalesce(v.contact_email,c.email) is not null as has_email,
      v.kind<>'block' and v.status in ('booked','confirmed') and coalesce(v.contact_phone,c.phone) is not null and not coalesce(c.reminders_off,false) and coalesce(v.remind_day_at,v.remind_soon_at) is null as remindable, coalesce(r.name,'') as resource, case when v.kind='stay' then r.tone else sv.tone end as tone,
      case v.attention when 'cancelled' then v.cancelled_at when 'moved' then v.moved_at else v.created_at end as since,
      v.status<>'cancelled' and v.starts_at < t.next_at and v.ends_at > t.from_at as near,
      v.kind<>'block' and (v.attention is not null or v.status='pending') and v.ends_at > now()-interval '1 day' as matter
    from public.visits v cross join t
      left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      left join public.booking_services sv on sv.organization_id=v.organization_id and sv.id=v.service_id
      left join public.booking_resources r on r.organization_id=v.organization_id and r.id=v.resource_id
    where v.organization_id=target_organization_id and v.ends_at > t.from_at-interval '1 day'
      and ((v.status<>'cancelled' and v.starts_at < t.next_at) or v.attention is not null or v.status='pending')
  ), work as (
    select h.created_at as at, case h.event_type when 'classified' then 'sorted' when 'reply_drafted' then 'drafted' else 'replied' end as what
      from public.inbox_case_history h, t where h.organization_id=target_organization_id and h.created_at>=t.from_at and h.created_at<t.to_at
        and (h.event_type in ('classified','reply_drafted') or (h.event_type='reply_sent' and h.details @> '{"automated":true}'::jsonb))
    union all select v.created_at, 'booked' from public.visits v, t where v.organization_id=target_organization_id and v.source='online' and v.created_at>=t.from_at and v.created_at<t.to_at
    union all select m.sent_at, 'reminded' from public.scheduled_messages m, t where m.organization_id=target_organization_id and m.kind='visit' and m.status='sent' and m.sent_at>=t.from_at and m.sent_at<t.to_at
    union all select p.published_at, 'published' from public.social_posts p, t where p.organization_id=target_organization_id and p.status='published' and p.published_at>=t.from_at and p.published_at<t.to_at
  )
  select jsonb_build_object(
    'settings',(select jsonb_build_object('trade',s.trade,'mode',s.mode,'online',s.online_enabled and s.slug is not null,'remindDay',s.remind_day,'remindSoon',s.remind_soon,'checkin',s.checkin_time,'checkout',s.checkout_time)
      from public.booking_settings s where s.organization_id=target_organization_id),
    'hours',(select jsonb_build_object('from',b.opens_at,'to',b.closes_at) from public.business_hours b where b.organization_id=target_organization_id and b.weekday=extract(isodow from target_day)::integer and b.is_open),
    'rooms',(select count(*) from public.booking_resources r where r.organization_id=target_organization_id and r.kind='room' and r.is_active),
    'mailbox',exists(select 1 from public.organization_integrations i where i.organization_id=target_organization_id and i.connection_status='connected' and i.provider in ('google_gmail','microsoft_outlook','imap_mail')),
    'visits',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'status',l.status,'title',l.title,'startsAt',l.starts_at,'endsAt',l.ends_at,'people',l.people,'who',l.who,'address',l.address,'resource',l.resource,'tone',l.tone,'hasEmail',l.has_email,'remindable',l.remindable) order by l.starts_at, l.id),'[]'::jsonb) from (select * from list where near order by starts_at limit 200) l),
    'matters',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'status',l.status,'attention',l.attention,'title',l.title,'startsAt',l.starts_at,'who',l.who,'since',l.since) order by l.starts_at, l.id),'[]'::jsonb) from (select * from list where matter order by starts_at limit 30) l),
    'earlier',(select count(*) from public.visits v where v.organization_id=target_organization_id and v.wants_earlier and v.status in ('booked','confirmed') and v.starts_at>now()),
    'work',(select coalesce(jsonb_agg(jsonb_build_object('slot',w.slot,'what',w.what,'count',w.n) order by w.slot, w.what),'[]'::jsonb)
      from (select (extract(hour from at at time zone 'Europe/Warsaw')*2+floor(extract(minute from at at time zone 'Europe/Warsaw')/30))::integer as slot, what, count(*) as n from work group by 1,2) w));
$function$;
revoke all on function public.day_overview(uuid,date) from public, anon, authenticated;
grant execute on function public.day_overview(uuid,date) to authenticated, service_role;

-- Dostęp do wszystkich funkcji menu w jednym zapytaniu. Zasady i kontrola członkostwa są w istniejącej funkcji.
create function public.my_feature_access(target_organization_id uuid, features text[])
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  select coalesce(jsonb_object_agg(f.key,public.system_admin_feature_access(auth.uid(),target_organization_id,auth.uid(),f.key)),'{}'::jsonb)
  from (select distinct unnest(features[1:40]) as key) f where f.key is not null;
$function$;
revoke all on function public.my_feature_access(uuid,text[]) from public, anon, authenticated;
grant execute on function public.my_feature_access(uuid,text[]) to authenticated;

-- ---------------------------------------------------------------- Logo firmy

-- Plik z telefonu albo komputera leży w prywatnym folderze firmy (bucket organization-media).
-- Firma może wskazać tylko plik ze swojego folderu, a bez logowania widać go wyłącznie pod adresem /logo/<losowa nazwa>.
alter table public.business_profiles add column logo_path text;
alter table public.business_profiles add constraint business_profiles_logo_path_check
  check (logo_path is null or (starts_with(logo_path, organization_id::text || '/logo-') and logo_path ~ '^[0-9a-f-]{36}/logo-[0-9a-f-]{36}\.(png|jpg)$'));
grant select (logo_path), update (logo_path) on public.business_profiles to authenticated;

notify pgrst,'reload schema';
