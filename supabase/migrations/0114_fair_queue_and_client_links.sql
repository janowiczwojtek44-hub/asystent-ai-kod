/*
 Sprawiedliwa kolejka AI, link do rezerwacji bez władzy nad cudzą kartoteką i jedna firma na stronę Facebooka.

 1. Kolejka skrzynki. Do tej pory aplikacja brała 60 (przy szkicach 20) najstarszych wiadomości ze wszystkich firm i dopiero potem odrzucała kanały
    z wyłączonym AI. Kilkadziesiąt takich wiadomości jednej firmy zatrzymywało segregowanie wszystkim. Teraz kanał i plan firmy sprawdza zapytanie,
    a firmy idą po kolei: następna jest ta, która czeka na swoją kolej najdłużej (asystent_private.inbox_ai_turns).
 2. Rezerwacja przez internet podpina się do kartoteki po telefonie lub e-mailu, których nikt nie sprawdza. Kto podał cudzy numer, mógł na stronie
    rezerwacji wyłączyć tej osobie przypomnienia i skasować zgodę marketingową. Teraz kartotekę zmienia tylko link, który dostała ta osoba: wysłany
    na e-mail z kartoteki albo do wizyty wpisanej przez firmę. W pozostałych przypadkach wyłączają się wiadomości o tej jednej rezerwacji (visits.reminders_off).
 3. Tę samą stronę na Facebooku mogły wybrać dwie firmy i nie było wiadomo, która dostanie wiadomości. Drugiej nie pozwalamy jej wybrać,
    dopóki pierwsza jest połączona i ma działającą Skrzynkę.

 Niczego nie usuwamy. Nowa tabela ma RLS bez polityk i jest w schemacie, do którego nie ma dostępu z zewnątrz. Nowa kolumna ma wartość domyślną,
 więc poprzednia wersja aplikacji działa dalej bez zmian.
*/
do $preflight$
begin
  if to_regprocedure('asystent_private.trial_account_hashes(uuid)') is null then raise exception '0114 requires 0113_trial_once_per_account'; end if;
end
$preflight$;

-- 1. Kolejka skrzynki ---------------------------------------------------------------------------------------------------------------------

create table asystent_private.inbox_ai_turns (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  phase text not null check (phase in ('reply','triage')),
  served_at timestamptz not null,
  primary key (organization_id, phase)
);
alter table asystent_private.inbox_ai_turns enable row level security;
revoke all on asystent_private.inbox_ai_turns from public, anon, authenticated;

-- Wiadomości, którymi AI ma się zająć w jednej firmie. Kanał: włączone AI albo prośba właściciela o szkice z przeglądu skrzynki.
-- Osobne gałęzie, żeby każda trafiała w swój indeks (inbox_cases_triage_queue_idx, inbox_cases_reply_queue_idx).
create function asystent_private.inbox_ai_waiting(target_organization_id uuid, target_phase text)
returns setof public.inbox_cases language sql stable security definer set search_path=pg_catalog,public
as $function$
  with modes as (
    select s.channel from public.inbox_channel_settings s where s.organization_id=target_organization_id
      and (s.mode in ('suggest','automatic') or (target_phase='triage' and s.mode='triage'))
  ), reviews as (
    select r.channel from public.mailbox_reviews r where r.organization_id=target_organization_id and r.drafts and r.requested_at>=now()-interval '7 days'
  )
  select c.* from public.inbox_cases c
  where target_phase='triage' and c.organization_id=target_organization_id and c.last_analyzed_at is null and c.reply_status='none'
    and c.status='new' and not c.ai_paused and c.last_error_code is null and (c.ai_retry_at is null or c.ai_retry_at<=now())
    and (c.in_review or c.created_at>=now()-interval '3 days')
    and (c.channel in (select channel from modes) or (c.in_review and c.channel in (select channel from reviews)))
  union all
  select c.* from public.inbox_cases c
  where target_phase='reply' and c.organization_id=target_organization_id and c.needs_ai_reply and c.reply_status='none'
    and c.status<>'resolved' and not c.ai_paused and (c.ai_retry_at is null or c.ai_retry_at<=now())
    -- Sprawa z brakiem wiedzy wraca tylko wtedy, gdy właściciel dopisał odpowiedź. Wtedy nie liczy się, ile ma dni.
    and (c.in_review or c.created_at>=now()-interval '3 days' or c.last_error_code='ai_missing_knowledge')
    and (c.channel in (select channel from modes) or (c.in_review and c.channel in (select channel from reviews)));
$function$;

-- Następna praca dla AI: jedna firma i jeden rodzaj pracy. Pierwszeństwo ma ten, kto najdłużej czeka na swoją kolej, potem odpowiedzi, potem starsza wiadomość.
-- only_organization: właściciel patrzy na przegląd skrzynki, więc liczy się tylko jego firma i najnowsze wiadomości.
create function public.next_inbox_ai_cases(only_organization uuid default null, only_phase text default null, skip uuid[] default '{}', max_rows integer default 20)
returns table(phase text, organization_id uuid, case_ids uuid[]) language plpgsql volatile security definer set search_path=pg_catalog,public
as $function$
declare pick record;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  for pick in
    with firms as (
      select s.organization_id as id from public.inbox_channel_settings s where s.mode in ('triage','suggest','automatic') and (only_organization is null or s.organization_id=only_organization)
      union
      select r.organization_id from public.mailbox_reviews r where r.drafts and r.requested_at>=now()-interval '7 days' and (only_organization is null or r.organization_id=only_organization)
    )
    select f.id, p.name, w.oldest from firms f cross join (values('reply',0),('triage',1)) p(name,rank)
      cross join lateral (select min(c.created_at) as oldest from asystent_private.inbox_ai_waiting(f.id,p.name) c) w
      left join asystent_private.inbox_ai_turns t on t.organization_id=f.id and t.phase=p.name
    where w.oldest is not null and (only_phase is null or p.name=only_phase) and not f.id=any(coalesce(skip,'{}'))
    order by t.served_at nulls first, p.rank, w.oldest, f.id
  loop
    -- Firmom bez planu i próby wiadomości jeszcze przychodzą, ale AI ich nie czyta.
    continue when cardinality(public.ai_ready_organizations(array[pick.id]))=0;
    insert into asystent_private.inbox_ai_turns as t(organization_id,phase,served_at) values(pick.id,pick.name,clock_timestamp())
      on conflict on constraint inbox_ai_turns_pkey do update set served_at=excluded.served_at;
    phase := pick.name; organization_id := pick.id;
    case_ids := array(select c.id from asystent_private.inbox_ai_waiting(pick.id,pick.name) c
      order by case when only_organization is not null then c.received_at end desc nulls last, c.created_at, c.id limit greatest(1,least(coalesce(max_rows,20),100)));
    return next;
    return;
  end loop;
end
$function$;

revoke all on function asystent_private.inbox_ai_waiting(uuid,text) from public, anon, authenticated;
revoke all on function public.next_inbox_ai_cases(uuid,text,uuid[],integer) from public, anon, authenticated;
grant execute on function public.next_inbox_ai_cases(uuid,text,uuid[],integer) to service_role;

-- 2. Link do rezerwacji a kartoteka ---------------------------------------------------------------------------------------------------------

alter table public.visits add column reminders_off boolean not null default false;
comment on column public.visits.reminders_off is 'Klient wyłączył wiadomości o tej jednej rezerwacji. Całą kartotekę wyłącza clients.reminders_off.';

-- „Wiadomości od firmy” na stronie rezerwacji. from_message: link przyszedł w wiadomości, a nie ze strony tuż po rezerwacji.
-- Zwraca, co zostało zmienione: client (cała kartoteka) albo visit (tylko ta rezerwacja).
create function public.set_visit_messages(target_visit_id uuid, turn_on boolean, from_message boolean)
returns text language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare v public.visits; declare card_email text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if turn_on is null then raise exception 'Choice required' using errcode='22023'; end if;
  select * into v from public.visits where id=target_visit_id and kind<>'block' for update;
  if v.id is null then return null; end if;
  select c.email into card_email from public.clients c where c.organization_id=v.organization_id and c.id=v.client_id;
  if v.client_id is not null and (v.source<>'online' or (coalesce(from_message,false) and v.contact_email is null and nullif(card_email,'') is not null)) then
    update public.clients c set reminders_off=not turn_on, marketing_consent_at=case when turn_on then c.marketing_consent_at end
      where c.organization_id=v.organization_id and c.id=v.client_id;
    if turn_on then update public.visits set reminders_off=false where id=v.id and reminders_off; end if;
    return 'client';
  end if;
  update public.visits set reminders_off=not turn_on where id=v.id and reminders_off=turn_on;
  return 'visit';
end
$function$;
revoke all on function public.set_visit_messages(uuid,boolean,boolean) from public, anon, authenticated;
grant execute on function public.set_visit_messages(uuid,boolean,boolean) to service_role;

-- Te same funkcje co w 0099 i 0109, z jednym warunkiem więcej: not v.reminders_off.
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
      and local_hour between 7 and 20 and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false) and not v.reminders_off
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
      and local_hour between 7 and 20 and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false) and not v.reminders_off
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
        and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false) and not v.reminders_off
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
    'channel',asystent_private.company_mailbox(m.organization_id,m.mail_channel),'to',nullif(m.notify_email,''),'trade',m.trade,'fields',m.client_fields,'askArrival',m.ask_arrival,
    'business',jsonb_build_object('name',p.business_name,'email',p.business_email),
    'visits',coalesce((select jsonb_agg(jsonb_build_object('startsAt',v.starts_at,'endsAt',v.ends_at,'title',v.title,'kind',v.kind,'status',v.status,
        'clientName',coalesce(v.contact_name,c.name),'clientPhone',coalesce(v.contact_phone,c.phone),'address',v.address,
        'people',v.people,'details',coalesce(c.details,'{}'::jsonb),'clientNote',v.client_note,'priceGr',v.price_gr,'deposit',asystent_private.deposit_json(v),
        'resource',r.name,'roomNumber',nullif(r.room_number,''),'arrival',to_char(v.arrival_time,'HH24:MI')) order by v.starts_at, v.arrival_time nulls last, r.position, r.room_number)
      from public.visits v left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
        left join public.booking_resources r on r.organization_id=v.organization_id and r.id=v.resource_id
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

create or replace function asystent_private.waiting_for_slot(target_organization_id uuid, slot_start timestamptz, freed_by uuid) returns setof public.visits
language sql stable security definer set search_path=pg_catalog,public
as $function$
  select v.* from public.visits v left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
  where v.organization_id=target_organization_id and v.kind='visit' and v.wants_earlier and v.status in ('booked','confirmed')
    and v.starts_at > slot_start and v.starts_at > now() and v.id is distinct from freed_by and v.service_id is not null
    and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false) and not v.reminders_off;
$function$;

create or replace function public.day_overview(target_organization_id uuid, target_day date)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  with t as (
    select target_day::timestamp at time zone 'Europe/Warsaw' as from_at, (target_day+1)::timestamp at time zone 'Europe/Warsaw' as to_at, (target_day+2)::timestamp at time zone 'Europe/Warsaw' as next_at
  ), list as (
    select v.id, v.kind, v.status, v.title, v.starts_at, v.ends_at, v.people, v.address, v.attention, v.cancelled_by, v.wants_earlier, coalesce(v.contact_name,c.name,'') as who,
      coalesce(v.contact_email,c.email) is not null as has_email,
      v.kind<>'block' and v.status in ('booked','confirmed') and coalesce(v.contact_phone,c.phone) is not null and not coalesce(c.reminders_off,false) and not v.reminders_off and coalesce(v.remind_day_at,v.remind_soon_at) is null as remindable, coalesce(r.name,'') as resource, coalesce(r.room_number,'') as room_number, to_char(v.arrival_time,'HH24:MI') as arrival, case when v.kind='stay' then r.tone else sv.tone end as tone,
      case v.attention when 'cancelled' then v.cancelled_at when 'moved' then v.moved_at when 'arrival' then v.updated_at else v.created_at end as since,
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
    'settings',(select jsonb_build_object('trade',s.trade,'mode',s.mode,'online',s.online_enabled and s.slug is not null,'remindDay',s.remind_day,'remindSoon',s.remind_soon,'checkin',s.checkin_time,'checkout',s.checkout_time,'askArrival',s.ask_arrival)
      from public.booking_settings s where s.organization_id=target_organization_id),
    'hours',(select jsonb_build_object('from',b.opens_at,'to',b.closes_at) from public.business_hours b where b.organization_id=target_organization_id and b.weekday=extract(isodow from target_day)::integer and b.is_open),
    'rooms',(select count(*) from public.booking_resources r where r.organization_id=target_organization_id and r.kind='room' and r.is_active),
    'mailbox',exists(select 1 from public.organization_integrations i where i.organization_id=target_organization_id and i.connection_status='connected' and i.provider in ('google_gmail','microsoft_outlook','imap_mail')),
    'visits',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'status',l.status,'title',l.title,'startsAt',l.starts_at,'endsAt',l.ends_at,'people',l.people,'who',l.who,'address',l.address,'resource',l.resource,'roomNumber',l.room_number,'arrival',l.arrival,'tone',l.tone,'hasEmail',l.has_email,'remindable',l.remindable,'deposit',l.deposit) order by l.starts_at, l.id),'[]'::jsonb) from (select * from list where near order by starts_at limit 200) l),
    'matters',(select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'kind',l.kind,'status',l.status,'attention',l.attention,'cancelledBy',l.cancelled_by,'title',l.title,'startsAt',l.starts_at,'arrival',l.arrival,'who',l.who,'since',l.since,'deposit',l.deposit) order by l.starts_at, l.id),'[]'::jsonb) from (select * from list where matter order by starts_at limit 30) l),
    'earlier',(select count(*) from public.visits v where v.organization_id=target_organization_id and v.wants_earlier and v.status in ('booked','confirmed') and v.starts_at>now()),
    'work',(select coalesce(jsonb_agg(jsonb_build_object('slot',w.slot,'what',w.what,'count',w.n) order by w.slot, w.what),'[]'::jsonb)
      from (select (extract(hour from at at time zone 'Europe/Warsaw')*2+floor(extract(minute from at at time zone 'Europe/Warsaw')/30))::integer as slot, what, count(*) as n from work group by 1,2) w));
$function$;

-- 3. Jedna firma na stronę Facebooka -------------------------------------------------------------------------------------------------------

-- Ta sama funkcja co w 0090, z odmową, gdy stronę obsługuje już inna firma.
create or replace function public.select_meta_page(target_organization_id uuid, actor_user_id uuid, target_page_id text)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')
  ) then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  if not exists (
    select 1 from public.organization_meta_pages p
    where p.organization_id = target_organization_id and p.page_id = target_page_id
      and p.is_available and p.page_tasks && array['CREATE_CONTENT','MANAGE']::text[]
  ) then raise exception 'Page is unavailable or lacks CREATE_CONTENT access' using errcode = '42501'; end if;
  -- Dwa zapisy naraz: drugi czeka i widzi już wybór pierwszego.
  perform pg_advisory_xact_lock(hashtextextended('meta-page:'||target_page_id,0));
  if exists (
    select 1 from public.organization_integrations i
    where i.provider = 'meta' and i.connection_status = 'connected' and i.selected_meta_page_id = target_page_id
      and i.organization_id <> target_organization_id and public.collects_inbox(i.organization_id)
  ) then raise exception 'Page is used by another organization' using errcode = '23505'; end if;
  update public.organization_integrations i set selected_meta_page_id = target_page_id
  where i.organization_id = target_organization_id and i.provider = 'meta' and i.connection_status = 'connected';
  if not found then raise exception 'Meta connection unavailable' using errcode = 'P0002'; end if;
end
$function$;
