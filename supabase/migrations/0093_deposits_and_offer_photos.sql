-- Zaliczki przy rezerwacji oraz zdjęcia i cechy oferty (usługi, pokoje, osoby).
--
-- Zasady:
--  * migracja dodaje kolumny, jedną tabelę i nowe wersje funkcji z 0092; poszerza trzy ograniczenia
--    (dłuższy opis usługi i pokoju, powód odwołania „deadline”). Niczego nie usuwa i nie zmienia danych;
--  * pieniądze idą prosto na konto firmy. Aplikacja liczy kwotę, pokazuje dane do wpłaty i pilnuje terminu;
--  * status „pending” z deposit_asked_at i bez deposit_paid_at = rezerwacja zajmuje termin i czeka na wpłatę;
--    „pending” bez deposit_asked_at = jak dotąd czeka na decyzję firmy;
--  * dane do wpłaty czyta firma oraz serwer dla osoby z podpisanym linkiem do własnej rezerwacji.

-- ---------------------------------------------------------------- Ustawienia zaliczki

alter table public.booking_settings
  -- none: bez zaliczek, percent: procent ceny, fixed: stała kwota, chosen: tylko pozycje z własną kwotą
  add column deposit_mode text not null default 'none' check (deposit_mode in ('none','percent','fixed','chosen')),
  add column deposit_percent smallint not null default 30 check (deposit_percent between 1 and 100),
  add column deposit_fixed_gr integer check (deposit_fixed_gr between 100 and 100000000),
  -- Zaliczka wraca, gdy umowa nie dojdzie do skutku; zadatek ma inne skutki, więc słowo wybiera firma.
  add column deposit_kind text not null default 'zaliczka' check (deposit_kind in ('zaliczka','zadatek')),
  add column deposit_days smallint not null default 3 check (deposit_days between 0 and 30),
  -- Zwalnianie terminu bez wpłaty jest domyślnie wyłączone: pieniądze mogły dojść, a nikt ich nie zaznaczył.
  add column deposit_release boolean not null default false,
  add column deposit_terms text not null default '' check (char_length(deposit_terms) <= 600),
  add column pay_name text not null default '' check (char_length(pay_name) <= 70),
  -- 26 cyfr polskiego konta z poprawną sumą kontrolną: literówka nie wyśle pieniędzy gdzie indziej.
  add column pay_account text constraint booking_settings_pay_account_check check (case when pay_account is null then true
    when pay_account ~ '^[0-9]{26}$' then mod((substr(pay_account,3)||'2521'||left(pay_account,2))::numeric,97)=1 else false end),
  add column pay_blik text check (pay_blik ~ '^\+48[0-9]{9}$'),
  add constraint booking_settings_deposit_check check (deposit_mode='none'
    or ((pay_account is not null or pay_blik is not null) and (deposit_mode<>'fixed' or deposit_fixed_gr is not null)));

-- ---------------------------------------------------------------- Oferta: własna zaliczka, cechy, dłuższy opis

alter table public.booking_services
  -- puste = zasada firmy, 0 = bez zaliczki, inaczej kwota za rezerwację
  add column deposit_gr integer check (deposit_gr between 0 and 100000000),
  add column features text[] not null default '{}' check (cardinality(features) <= 12 and char_length(array_to_string(features,'')) <= 480),
  drop constraint booking_services_description_check,
  add constraint booking_services_description_check check (char_length(description) <= 1200);

alter table public.booking_resources
  add column deposit_gr integer check (deposit_gr between 0 and 100000000),
  add column features text[] not null default '{}' check (cardinality(features) <= 12 and char_length(array_to_string(features,'')) <= 480),
  drop constraint booking_resources_description_check,
  add constraint booking_resources_description_check check (char_length(description) <= 1200);

-- ---------------------------------------------------------------- Zaliczka przy rezerwacji

alter table public.visits
  add column deposit_gr integer check (deposit_gr between 1 and 100000000),
  -- Rodzaj z chwili rezerwacji: późniejsza zmiana ustawień nie zmienia zawartej umowy.
  add column deposit_kind text check (deposit_kind in ('zaliczka','zadatek')),
  add column deposit_asked_at timestamptz,
  add column deposit_due_on date,
  add column deposit_sent_at timestamptz,
  add column deposit_paid_at timestamptz,
  -- Rozliczenie po odwołaniu: zwrócona albo (zadatek) zatrzymana.
  add column deposit_settled_at timestamptz,
  add column deposit_kept boolean not null default false,
  add column deposit_remind_at timestamptz,
  add column deposit_late_at timestamptz,
  add constraint visits_deposit_check check (case when deposit_gr is null
    then num_nonnulls(deposit_kind,deposit_asked_at,deposit_due_on,deposit_sent_at,deposit_paid_at,deposit_settled_at)=0 and not deposit_kept
    else deposit_kind is not null and (deposit_asked_at is null or deposit_due_on is not null)
      and (deposit_settled_at is null or deposit_paid_at is not null) and (not deposit_kept or deposit_settled_at is not null) end),
  drop constraint visits_cancelled_by_check,
  add constraint visits_cancelled_by_check check (cancelled_by in ('owner','client','deadline'));
create index visits_deposit_due_idx on public.visits(deposit_due_on) where status='pending' and deposit_asked_at is not null and deposit_paid_at is null;
create index visits_deposit_refund_idx on public.visits(organization_id, starts_at) where status='cancelled' and deposit_paid_at is not null and deposit_settled_at is null;

-- Zaliczka w jednym kształcie dla wiadomości, planu dnia i ekranu Start.
create function asystent_private.deposit_json(item public.visits)
returns jsonb language sql stable set search_path=pg_catalog
as $function$
  select case when item.deposit_gr is not null then jsonb_build_object('gr',item.deposit_gr,'kind',item.deposit_kind,'askedAt',item.deposit_asked_at,'dueOn',item.deposit_due_on,
    'sentAt',item.deposit_sent_at,'paidAt',item.deposit_paid_at,'settledAt',item.deposit_settled_at,'kept',item.deposit_kept) end;
$function$;

-- Czy tego dnia banki księgują zwykłe przelewy: nie w weekendy i nie w polskie święta.
create function asystent_private.is_bank_day(day date)
returns boolean language plpgsql immutable set search_path=pg_catalog
as $function$
declare y integer := extract(year from day); declare a integer := y%19; declare b integer := y/100; declare c integer := y%100;
declare h integer; declare l integer; declare m integer; declare easter date;
begin
  if extract(isodow from day) > 5 or to_char(day,'MM-DD') in ('01-01','01-06','05-01','05-03','08-15','11-01','11-11','12-24','12-25','12-26') then return false; end if;
  -- Wielkanoc (algorytm gregoriański), od niej poniedziałek wielkanocny i Boże Ciało.
  h := (19*a+b-b/4-(b-(b+8)/25+1)/3+15)%30; l := (32+2*(b%4)+2*(c/4)-h-c%4)%7; m := (a+11*h+22*l)/451;
  easter := make_date(y,(h+l-7*m+114)/31,(h+l-7*m+114)%31+1);
  return day not in (easter+1,easter+60);
end
$function$;
revoke all on function asystent_private.deposit_json(public.visits), asystent_private.is_bank_day(date) from public, anon, authenticated;
grant execute on function asystent_private.deposit_json(public.visits) to authenticated, service_role;
grant execute on function asystent_private.is_bank_day(date) to service_role;

-- Wpłata, jej cofnięcie albo zmiana kwoty: niewysłana jeszcze wiadomość o zaliczce traci sens, tak samo jak przy zmianie terminu.
drop trigger visits_drop_messages_on_change on public.visits;
create trigger visits_drop_messages_on_change before update of status, starts_at, deposit_paid_at, deposit_gr on public.visits for each row
  when ((new.status='cancelled' and old.status<>'cancelled') or new.starts_at<>old.starts_at
    or (new.deposit_paid_at is null)<>(old.deposit_paid_at is null) or new.deposit_gr is distinct from old.deposit_gr)
  execute function asystent_private.drop_outdated_visit_messages();

-- ---------------------------------------------------------------- Zdjęcia oferty

/*
 Pliki leżą w prywatnym folderze firmy: <firma>/oferta-<id>.jpg i mniejszy <firma>/oferta-<id>-s.jpg.
 Bez logowania widać je tylko pod /zdjecie/<id>.jpg i tylko dopóki istnieje wiersz. Identyfikator jest kluczem
 głównym, więc inna firma nie podstawi swojego pliku pod ten sam adres.
*/
create table public.booking_photos (
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  service_id uuid,
  resource_id uuid,
  position smallint not null default 0 check (position between 0 and 9999),
  width smallint not null check (width between 1 and 4000),
  height smallint not null check (height between 1 and 4000),
  created_at timestamptz not null default now(),
  check (num_nonnulls(service_id,resource_id)=1),
  foreign key (organization_id, service_id) references public.booking_services(organization_id, id) on delete cascade,
  foreign key (organization_id, resource_id) references public.booking_resources(organization_id, id) on delete cascade
);
create index booking_photos_org_idx on public.booking_photos(organization_id, position, created_at);
create index booking_photos_service_idx on public.booking_photos(organization_id, service_id) where service_id is not null;
create index booking_photos_resource_idx on public.booking_photos(organization_id, resource_id) where resource_id is not null;

alter table public.booking_photos enable row level security;
alter table public.booking_photos force row level security;
revoke all on public.booking_photos from public, anon, authenticated;
grant select, insert, delete on public.booking_photos to authenticated;
-- Zmienić można tylko kolejność. Firma, pozycja oferty i plik zostają takie jak przy dodaniu.
grant update (position) on public.booking_photos to authenticated;
grant all on public.booking_photos to service_role;
create policy booking_photos_read on public.booking_photos for select to authenticated using ((select asystent_private.is_org_member(organization_id)));
create policy booking_photos_insert on public.booking_photos for insert to authenticated with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_photos_update on public.booking_photos for update to authenticated using ((select asystent_private.can_manage_visits(organization_id))) with check ((select asystent_private.can_manage_visits(organization_id)));
create policy booking_photos_delete on public.booking_photos for delete to authenticated using ((select asystent_private.is_org_manager(organization_id)));

-- To samo zabezpieczenie dla logo: nazwa pliku z publicznego adresu należy do jednej firmy.
create unique index business_profiles_logo_file_key on public.business_profiles ((split_part(logo_path,'/',2))) where logo_path is not null;

-- ---------------------------------------------------------------- Nowe wersje funkcji z 0092

-- Rezerwacja online: może czekać na zaliczkę.
create or replace function public.book_visit_online(target_organization_id uuid, booking jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare cfg public.booking_settings; declare svc public.booking_services; declare slot record; declare known public.clients;
declare from_at timestamptz := (booking->>'starts_at')::timestamptz; declare to_at timestamptz := (booking->>'ends_at')::timestamptz;
declare candidates uuid[] := coalesce((select array_agg(value::uuid) from jsonb_array_elements_text(coalesce(booking->'candidates','[]'::jsonb))),'{}');
declare who text := btrim(booking->>'name'); declare tel text := nullif(booking->>'phone',''); declare mail text := nullif(lower(btrim(booking->>'email')),'');
declare consent boolean := coalesce((booking->>'marketing')::boolean,false); declare hash text := nullif(booking->>'request_hash','');
declare booking_kind text := coalesce(booking->>'kind','visit'); declare new_id uuid; declare new_status text; declare same_person boolean;
-- Zaliczkę liczy serwer (jak cenę); tu decydujemy, czy rezerwacja od razu na nią czeka, czy najpierw na zgodę firmy.
declare dep integer := nullif((booking->>'deposit_gr')::integer,0); declare due date := nullif(booking->>'deposit_due_on','')::date; declare asks boolean;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if booking_kind not in ('visit','stay') or from_at is null or to_at is null or to_at<=from_at or who is null or who='' or (tel is null and mail is null) then
    return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into cfg from public.booking_settings where organization_id=target_organization_id;
  if cfg.organization_id is null or not cfg.online_enabled or not asystent_private.visits_enabled(target_organization_id) then
    return jsonb_build_object('ok',false,'code','offline'); end if;
  if cfg.deposit_mode='none' then dep := null; end if;
  asks := dep is not null and cfg.auto_confirm;
  if asks and due is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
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

  new_status := case when cfg.auto_confirm and not asks then 'booked' else 'pending' end;
  insert into public.visits(organization_id,kind,status,client_id,service_id,resource_id,title,starts_at,ends_at,people,price_gr,address,client_note,
    contact_name,contact_phone,contact_email,source,attention,wants_earlier,request_hash,
    deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on)
  values(target_organization_id,booking_kind,new_status,known.id,svc.id,slot.resource,left(coalesce(booking->>'title',svc.name,''),160),from_at,to_at,
    nullif(booking->>'people','')::smallint,nullif(booking->>'price_gr','')::integer,left(coalesce(booking->>'address',''),300),left(coalesce(booking->>'client_note',''),1000),
    case when same_person or lower(btrim(known.name))=lower(who) then null else left(who,120) end,
    case when tel is distinct from known.phone then tel end,
    case when mail is distinct from lower(known.email) then mail end,
    'online','new',coalesce((booking->>'wants_earlier')::boolean,false),hash,
    dep,case when dep is not null then cfg.deposit_kind end,case when asks then now() end,case when asks then due end)
  returning id into new_id;
  return jsonb_build_object('ok',true,'id',new_id,'status',new_status,'resource_id',slot.resource,'deposit',asks);
end
$function$;

-- Zmiana terminu przez klienta: termin wpłaty przesuwa się razem z wizytą.
create or replace function public.move_visit_online(target_visit_id uuid, new_starts_at timestamptz, new_ends_at timestamptz, candidates uuid[])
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
    confirmed_at=null, remind_day_at=null, remind_soon_at=null,
    -- Wpłata ma dotrzeć najpóźniej dzień przed nowym terminem (i nie wcześniej niż dziś).
    deposit_due_on=case when deposit_asked_at is not null and deposit_paid_at is null
      then greatest((now() at time zone 'Europe/Warsaw')::date, least(deposit_due_on, (new_starts_at at time zone 'Europe/Warsaw')::date-1)) else deposit_due_on end
  where id=item.id;
  return jsonb_build_object('ok',true,'status',new_status,'previous_starts_at',item.starts_at);
end
$function$;

-- Dane do wiadomości: zaliczka, konto do wpłaty i adres właściciela.
create or replace function asystent_private.visit_message(item public.visits, message_type text)
returns jsonb language sql stable security definer set search_path=pg_catalog,public
as $function$
  select jsonb_build_object(
    'type',message_type,'organization_id',item.organization_id,'visit_id',item.id,
    'actor',(select m.user_id from public.organization_members m where m.organization_id=item.organization_id and m.role in ('owner','admin') order by m.created_at limit 1),
    'channel',asystent_private.company_mailbox(item.organization_id,s.mail_channel),
    'to',coalesce(item.contact_email,c.email),
    'owner',case when s.notify_owner then coalesce(nullif(s.notify_email,''),nullif(p.business_email,'')) end,
    'visit',jsonb_build_object('kind',item.kind,'status',item.status,'title',item.title,'startsAt',item.starts_at,'endsAt',item.ends_at,'people',item.people,
      'priceGr',item.price_gr,'priceFrom',coalesce(sv.price_from and sv.price_gr is not distinct from item.price_gr,false),'address',item.address,'clientName',coalesce(item.contact_name,c.name),'place',sv.place,'prepNote',coalesce(sv.prep_note,''),'resource',r.name,'resourceKind',r.kind),
    'deposit',asystent_private.deposit_json(item),
    -- Dane do wpłaty tylko wtedy, gdy rezerwacja na nią czeka.
    'pay',case when item.status='pending' and item.deposit_asked_at is not null and item.deposit_paid_at is null
      then jsonb_build_object('account',s.pay_account,'name',coalesce(nullif(s.pay_name,''),p.business_name,''),'blik',s.pay_blik) end,
    'settings',jsonb_build_object('trade',s.trade,'slug',case when s.online_enabled then s.slug end,'cancelWindowH',s.cancel_window_h,'signature',s.signature,'rules',s.rules,'depositTerms',s.deposit_terms),
    'business',jsonb_build_object('name',p.business_name,'address',p.address,'phone',p.phone,'reviewUrl',p.google_review_url))
  from public.booking_settings s
  left join public.clients c on c.organization_id=item.organization_id and c.id=item.client_id
  left join public.booking_services sv on sv.organization_id=item.organization_id and sv.id=item.service_id
  left join public.booking_resources r on r.organization_id=item.organization_id and r.id=item.resource_id
  left join public.business_profiles p on p.organization_id=item.organization_id
  where s.organization_id=item.organization_id;
$function$;

-- Należne wiadomości: doszły przypomnienie o wpłacie, wiadomość po terminie i zwalnianie terminu.
create or replace function public.claim_visit_messages(batch_size integer default 6)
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

  -- 0. Minął termin wpłaty, a firma chce zwalniać takie rezerwacje: w południe pierwszego dnia, w którym banki księgują przelewy.
  --    Zgłoszony przelew zawsze wstrzymuje zwolnienie. Wiadomość dostaje klient i właściciel.
  if local_hour between 12 and 20 and asystent_private.is_bank_day(local_now::date) then
    return query with picked as (
      select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
      where v.status='pending' and v.deposit_asked_at is not null and v.deposit_paid_at is null and v.deposit_sent_at is null and s.deposit_release
        and v.deposit_due_on < local_now::date and v.deposit_due_on > local_now::date-8 and v.starts_at > now() and asystent_private.visits_enabled(v.organization_id)
      order by v.deposit_due_on, v.id limit lim for update of v skip locked
    ), marked as (update public.visits v set status='cancelled',cancelled_by='deadline',cancelled_at=now(),attention='cancelled' from picked where v.id=picked.id returning v.*)
    select asystent_private.visit_message(m::public.visits,'released') from marked m;
    get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;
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

  -- 3. Zaliczka: przypomnienie dzień przed terminem wpłaty, a po terminie wiadomość do właściciela.
  if local_hour between 10 and 20 then
    return query with picked as (
      select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
        left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      where v.status='pending' and v.deposit_asked_at is not null and v.deposit_paid_at is null and v.deposit_sent_at is null and v.deposit_remind_at is null
        and v.deposit_due_on between local_now::date and local_now::date+1 and v.deposit_asked_at < now()-interval '18 hours' and v.starts_at > now()
        and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false)
        and asystent_private.company_mailbox(v.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(v.organization_id)
      order by v.deposit_due_on, v.id limit lim for update of v skip locked
    ), marked as (update public.visits v set deposit_remind_at=now() from picked where v.id=picked.id returning v.*)
    select asystent_private.visit_message(m::public.visits,'deposit_remind') from marked m;
    get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;

    return query with picked as (
      select v.id from public.visits v join public.booking_settings s on s.organization_id=v.organization_id
      where v.status='pending' and v.deposit_asked_at is not null and v.deposit_paid_at is null and v.deposit_late_at is null and s.notify_owner
        and v.deposit_due_on < local_now::date and v.deposit_due_on > local_now::date-8 and v.ends_at > now()
        -- Przelew z piątku dochodzi w poniedziałek, więc czekamy na dzień roboczy, chyba że termin jest tuż-tuż.
        and (asystent_private.is_bank_day(local_now::date) or v.starts_at < now()+interval '2 days')
        and (not s.deposit_release or v.deposit_sent_at is not null or not asystent_private.is_bank_day(local_now::date))
        and asystent_private.company_mailbox(v.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(v.organization_id)
      order by v.deposit_due_on, v.id limit lim for update of v skip locked
    ), marked as (update public.visits v set deposit_late_at=now() from picked where v.id=picked.id returning v.*)
    select asystent_private.visit_message(m::public.visits,'deposit_late') from marked m;
    get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;
  end if;

  -- 4. Poranny plan dnia dla właściciela.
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
        'people',v.people,'details',coalesce(c.details,'{}'::jsonb),'clientNote',v.client_note,'priceGr',v.price_gr,'deposit',asystent_private.deposit_json(v)) order by v.starts_at)
      from public.visits v left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      where v.organization_id=m.organization_id and v.kind<>'block' and v.status in ('pending','booked','confirmed')
        and v.starts_at >= (local_now::date)::timestamp at time zone 'Europe/Warsaw' and v.starts_at < (local_now::date+1)::timestamp at time zone 'Europe/Warsaw'),'[]'::jsonb))
  from marked m left join public.business_profiles p on p.organization_id=m.organization_id;
  get diagnostics taken = row_count; lim := lim-taken; if lim<=0 then return; end if;

  -- 5. Prośba o opinię: tylko za zgodą klienta, raz na pół roku, w dzień.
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

    -- 6. „Czas na kolejną wizytę”: za zgodą, gdy klient nie ma już umówionego terminu.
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

-- Ekran Start: zaliczki, na które czekasz i które trzeba rozliczyć.
create or replace function public.day_overview(target_organization_id uuid, target_day date)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  with t as (
    select target_day::timestamp at time zone 'Europe/Warsaw' as from_at, (target_day+1)::timestamp at time zone 'Europe/Warsaw' as to_at, (target_day+2)::timestamp at time zone 'Europe/Warsaw' as next_at
  ), list as (
    select v.id, v.kind, v.status, v.title, v.starts_at, v.ends_at, v.people, v.address, v.attention, v.cancelled_by, v.wants_earlier, coalesce(v.contact_name,c.name,'') as who,
      coalesce(v.contact_email,c.email) is not null as has_email,
      v.kind<>'block' and v.status in ('booked','confirmed') and coalesce(v.contact_phone,c.phone) is not null and not coalesce(c.reminders_off,false) and coalesce(v.remind_day_at,v.remind_soon_at) is null as remindable, coalesce(r.name,'') as resource, case when v.kind='stay' then r.tone else sv.tone end as tone,
      case v.attention when 'cancelled' then v.cancelled_at when 'moved' then v.moved_at else v.created_at end as since,
      v.status<>'cancelled' and v.starts_at < t.next_at and v.ends_at > t.from_at as near,
      asystent_private.deposit_json(v) as deposit,
      -- Sprawa do załatwienia: nowe, zmienione, czekające i zaliczki do rozliczenia po odwołaniu. Wpłata, na którą klient ma jeszcze czas, sprawą nie jest.
      v.kind<>'block' and (((v.attention is not null or (v.status='pending' and (v.deposit_asked_at is null or v.deposit_sent_at is not null or v.deposit_due_on<target_day))) and v.ends_at > now()-interval '1 day') or (v.status='cancelled' and v.deposit_paid_at is not null and v.deposit_settled_at is null)) as matter
    from public.visits v cross join t
      left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
      left join public.booking_services sv on sv.organization_id=v.organization_id and sv.id=v.service_id
      left join public.booking_resources r on r.organization_id=v.organization_id and r.id=v.resource_id
    where v.organization_id=target_organization_id and ((v.ends_at > t.from_at-interval '1 day'
      and ((v.status<>'cancelled' and v.starts_at < t.next_at) or v.attention is not null or v.status='pending'))
      or (v.status='cancelled' and v.deposit_paid_at is not null and v.deposit_settled_at is null))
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
    'visits',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'status',l.status,'title',l.title,'startsAt',l.starts_at,'endsAt',l.ends_at,'people',l.people,'who',l.who,'address',l.address,'resource',l.resource,'tone',l.tone,'hasEmail',l.has_email,'remindable',l.remindable,'deposit',l.deposit) order by l.starts_at, l.id),'[]'::jsonb) from (select * from list where near order by starts_at limit 200) l),
    'matters',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'status',l.status,'attention',l.attention,'cancelledBy',l.cancelled_by,'title',l.title,'startsAt',l.starts_at,'who',l.who,'since',l.since,'deposit',l.deposit) order by l.starts_at, l.id),'[]'::jsonb) from (select * from list where matter order by starts_at limit 30) l),
    'earlier',(select count(*) from public.visits v where v.organization_id=target_organization_id and v.wants_earlier and v.status in ('booked','confirmed') and v.starts_at>now()),
    'work',(select coalesce(jsonb_agg(jsonb_build_object('slot',w.slot,'what',w.what,'count',w.n) order by w.slot, w.what),'[]'::jsonb)
      from (select (extract(hour from at at time zone 'Europe/Warsaw')*2+floor(extract(minute from at at time zone 'Europe/Warsaw')/30))::integer as slot, what, count(*) as n from work group by 1,2) w));
$function$;

notify pgrst,'reload schema';
