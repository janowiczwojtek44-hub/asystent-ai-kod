/*
 Zwolniony termin sam szuka chętnych.

 Ktoś odwołuje wizytę, a osoby, które zaznaczyły „Chcę wcześniejszy termin”, dostają e-mail z linkiem. Kto pierwszy kliknie, ten ma.
 O tym, czy termin jest nadal wolny, decyduje move_visit_online pod tą samą blokadą co każda rezerwacja.

 booking_settings.fill_gaps: opcja do włączenia, domyślnie wyłączona. Bez niej właściciel może poprosić o to przy pojedynczym odwołaniu.

 visit_openings, jeden wiersz na zwolniony termin:
 - cause: cancelled = ktoś odwołał, moved = ktoś przełożył wizytę i zostawił po sobie wolną godzinę.
 - status: new = czeka na wysłanie, offered = propozycje wysłane, taken = ktoś go wziął, closed = nie było komu albo termin minął.
 - offered: ilu osobom wysłano propozycję.
 - recovered_gr: cena wizyty, która weszła w miejsce odwołanej. Przy „moved” pusto, żeby tej samej straty nie liczyć dwa razy.
 visit_offers, jeden wiersz na osobę: którą dokładnie godzinę jej zaproponowano i co z tego wyszło.

 Zapisuje wyłącznie baza i serwer. Osoby z firmy tylko czytają. Tylko nowe rzeczy, dotychczasowe dane i uprawnienia bez zmian.
*/
alter table public.booking_settings add column fill_gaps boolean not null default false;
comment on column public.booking_settings.fill_gaps is 'Zwolniony termin od razu proponujemy e-mailem osobom, które chcą przyjść wcześniej.';

create table public.visit_openings (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  visit_id uuid,
  cause text not null check (cause in ('cancelled','moved')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'new' check (status in ('new','offered','taken','closed')),
  claimed_at timestamptz,
  offered smallint not null default 0 check (offered >= 0),
  offered_at timestamptz,
  taken_visit_id uuid,
  taken_at timestamptz,
  recovered_gr integer check (recovered_gr >= 0),
  created_at timestamptz not null default now(),
  unique (organization_id, id),
  check (ends_at > starts_at),
  check ((status = 'taken') = (taken_at is not null)),
  foreign key (organization_id, visit_id) references public.visits(organization_id, id) on delete set null (visit_id),
  foreign key (organization_id, taken_visit_id) references public.visits(organization_id, id) on delete set null (taken_visit_id)
);
create unique index visit_openings_live_idx on public.visit_openings (organization_id, visit_id, starts_at) where status in ('new','offered');
create index visit_openings_waiting_idx on public.visit_openings (starts_at) where status in ('new','offered');
create index visit_openings_org_idx on public.visit_openings (organization_id, created_at desc);
create index visit_openings_visit_idx on public.visit_openings (organization_id, visit_id) where visit_id is not null;
create index visit_openings_taken_visit_idx on public.visit_openings (organization_id, taken_visit_id) where taken_visit_id is not null;

create table public.visit_offers (
  opening_id uuid not null,
  visit_id uuid not null,
  organization_id uuid not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  answer text check (answer in ('taken','declined','gone')),
  created_at timestamptz not null default now(),
  primary key (opening_id, visit_id),
  check (ends_at > starts_at),
  foreign key (organization_id, opening_id) references public.visit_openings(organization_id, id) on delete cascade,
  foreign key (organization_id, visit_id) references public.visits(organization_id, id) on delete cascade
);
create index visit_offers_opening_idx on public.visit_offers (organization_id, opening_id);
create index visit_offers_visit_idx on public.visit_offers (organization_id, visit_id, created_at desc);
create index visits_wants_earlier_idx on public.visits (organization_id, starts_at) where wants_earlier and status in ('booked','confirmed');

alter table public.visit_openings enable row level security;
alter table public.visit_openings force row level security;
alter table public.visit_offers enable row level security;
alter table public.visit_offers force row level security;
revoke all on public.visit_openings, public.visit_offers from public, anon, authenticated, service_role;
grant select on public.visit_openings, public.visit_offers to authenticated;
grant select, insert, update on public.visit_openings, public.visit_offers to service_role;

create policy visit_openings_member_read on public.visit_openings for select to authenticated
  using ((select asystent_private.is_org_member(organization_id)) and (select asystent_private.organization_access_is_enabled(organization_id)));
create policy visit_offers_member_read on public.visit_offers for select to authenticated
  using ((select asystent_private.is_org_member(organization_id)) and (select asystent_private.organization_access_is_enabled(organization_id)));

-- Osoby, którym można zaproponować termin: chcą wcześniej, mają późniejszą pewną wizytę i adres e-mail, i nie wyłączyły wiadomości.
create function asystent_private.waiting_for_slot(target_organization_id uuid, slot_start timestamptz, freed_by uuid) returns setof public.visits
language sql stable security definer set search_path=pg_catalog,public
as $function$
  select v.* from public.visits v left join public.clients c on c.organization_id=v.organization_id and c.id=v.client_id
  where v.organization_id=target_organization_id and v.kind='visit' and v.wants_earlier and v.status in ('booked','confirmed')
    and v.starts_at > slot_start and v.starts_at > now() and v.id is distinct from freed_by and v.service_id is not null
    and coalesce(v.contact_email,c.email) is not null and not coalesce(c.reminders_off,false);
$function$;

-- Zapisuje zwolniony termin, jeśli ktokolwiek na niego czeka. Zwraca, ile osób czeka.
create function asystent_private.open_freed_slot(item public.visits, why text) returns integer
language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare people integer;
begin
  if item.kind<>'visit' or item.starts_at<=now() then return 0; end if;
  select count(*) into people from asystent_private.waiting_for_slot(item.organization_id,item.starts_at,item.id);
  if people>0 then
    insert into public.visit_openings(organization_id,visit_id,cause,starts_at,ends_at) values(item.organization_id,item.id,why,item.starts_at,item.ends_at) on conflict do nothing;
  end if;
  return people;
end
$function$;

-- Każda droga odwołania przechodzi przez tabelę visits, więc termin zauważa baza, a nie poszczególne ekrany.
create function asystent_private.note_freed_slot() returns trigger
language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare why text;
begin
  -- Wizyta wraca na swoje miejsce: termin nie jest już wolny.
  if old.status='cancelled' and new.status<>'cancelled' then
    update public.visit_openings set status='closed' where organization_id=new.organization_id and visit_id=new.id and status in ('new','offered');
    return null;
  end if;
  if old.status not in ('pending','booked','confirmed') then return null; end if;
  -- Gdy odwołuje właściciel, termin często wcale nie jest wolny (choroba, urlop). Wtedy pytamy go w okienku.
  if new.status='cancelled' and new.cancelled_by in ('client','deadline') then why := 'cancelled';
  elsif new.status<>'cancelled' and new.starts_at<>old.starts_at and new.attention='moved' and new.moved_at is distinct from old.moved_at and auth.role()='service_role' then why := 'moved';
  else return null; end if;
  if exists(select 1 from public.booking_settings s where s.organization_id=old.organization_id and s.fill_gaps) then perform asystent_private.open_freed_slot(old,why); end if;
  return null;
end
$function$;
create trigger visits_note_freed_slot after update of status, starts_at on public.visits for each row
  when (old.kind='visit' and (new.status is distinct from old.status or new.starts_at is distinct from old.starts_at)) execute function asystent_private.note_freed_slot();

-- Właściciel sam prosi o zaproponowanie terminu po odwołanej wizycie. Zwraca, ile osób na niego czeka.
create function public.offer_freed_slot(target_visit_id uuid) returns integer
language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare item public.visits;
begin
  select * into item from public.visits where id=target_visit_id;
  if item.id is null or not asystent_private.can_manage_visits(item.organization_id) then raise exception 'Not allowed' using errcode='42501'; end if;
  if item.status<>'cancelled' then return 0; end if;
  return asystent_private.open_freed_slot(item,'cancelled');
end
$function$;

-- Jeden zwolniony termin do rozesłania, razem z osobami i gotowymi danymi do wiadomości. Dwie minuty zwłoki to czas na „jednak cofnij”.
create function public.claim_visit_opening() returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare opening public.visit_openings; declare local_hour integer := extract(hour from now() at time zone 'Europe/Warsaw')::integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  update public.visit_openings set status='closed' where status in ('new','offered') and starts_at<=now();
  if local_hour not between 7 and 20 then return null; end if;
  select o.* into opening from public.visit_openings o join public.booking_settings s on s.organization_id=o.organization_id
  where o.status='new' and o.created_at<now()-interval '2 minutes' and (o.claimed_at is null or o.claimed_at<now()-interval '10 minutes')
    and asystent_private.company_mailbox(o.organization_id,s.mail_channel) is not null and asystent_private.visits_enabled(o.organization_id)
  order by o.starts_at, o.id limit 1 for update of o skip locked;
  if opening.id is null then return null; end if;
  update public.visit_openings set claimed_at=now() where id=opening.id;
  return jsonb_build_object('id',opening.id,'organizationId',opening.organization_id,'startsAt',opening.starts_at,'endsAt',opening.ends_at,
    'operator',(select m.user_id from public.organization_members m where m.organization_id=opening.organization_id and m.role in ('owner','admin') order by m.created_at limit 1),
    'candidates',coalesce((select jsonb_agg(asystent_private.visit_message(w::public.visits,'offer')||jsonb_build_object('serviceId',w.service_id,'resourceId',w.resource_id,'people',w.people) order by w.created_at)
      from (select v.* from asystent_private.waiting_for_slot(opening.organization_id,opening.starts_at,opening.visit_id) v
        -- Najwyżej dwie propozycje na dobę: to ma być miła wiadomość, a nie natręctwo.
        where (select count(*) from public.visit_offers f where f.organization_id=v.organization_id and f.visit_id=v.id and f.created_at>now()-interval '24 hours')<2
        order by v.created_at limit 10) w),'[]'::jsonb));
end
$function$;

-- Zapisuje propozycje i od razu wstawia e-maile do kolejki: jedno bez drugiego się nie zdarzy. offers: [{visit_id, starts_at, ends_at, recipient, subject, body}].
create function public.send_visit_offers(target_opening_id uuid, offers jsonb) returns integer
language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare opening public.visit_openings; declare actor uuid; declare box text; declare people integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  select * into opening from public.visit_openings where id=target_opening_id for update;
  if opening.id is null or opening.status<>'new' then return 0; end if;
  select m.user_id into actor from public.organization_members m where m.organization_id=opening.organization_id and m.role in ('owner','admin') order by m.created_at limit 1;
  select asystent_private.company_mailbox(opening.organization_id,s.mail_channel) into box from public.booking_settings s where s.organization_id=opening.organization_id;
  if actor is not null and box is not null then
    with offer as (
      select o.* from jsonb_to_recordset(coalesce(offers,'[]'::jsonb)) as o(visit_id uuid, starts_at timestamptz, ends_at timestamptz, recipient text, subject text, body text)
        join public.visits v on v.organization_id=opening.organization_id and v.id=o.visit_id and v.status in ('booked','confirmed') and v.starts_at>o.starts_at
      where o.starts_at>now() and o.ends_at>o.starts_at
    ), saved as (
      insert into public.visit_offers(opening_id,visit_id,organization_id,starts_at,ends_at) select opening.id,visit_id,opening.organization_id,starts_at,ends_at from offer on conflict do nothing returning visit_id
    )
    insert into public.scheduled_messages(organization_id,created_by,channel,recipient,subject,body,send_at,kind,visit_id)
      select opening.organization_id,actor,box,left(o.recipient,320),left(o.subject,300),left(o.body,8000),now(),'visit',o.visit_id from offer o join saved using(visit_id);
    get diagnostics people = row_count;
  end if;
  update public.visit_openings set status=case when coalesce(people,0)>0 then 'offered' else 'closed' end, offered=coalesce(people,0), offered_at=case when coalesce(people,0)>0 then now() end where id=opening.id;
  return coalesce(people,0);
end
$function$;

-- Propozycja, którą klient widzi na stronie swojej wizyty. open: można brać, gone: ktoś był szybszy.
create function public.get_visit_offer(target_visit_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  return (select jsonb_build_object('openingId',f.opening_id,'startsAt',f.starts_at,'endsAt',f.ends_at,'state',case when f.answer is null and o.status='offered' then 'open' else 'gone' end)
    from public.visit_offers f join public.visit_openings o on o.organization_id=f.organization_id and o.id=f.opening_id
      join public.visits v on v.organization_id=f.organization_id and v.id=f.visit_id
    where f.visit_id=target_visit_id and f.starts_at>now() and f.starts_at<v.starts_at and v.status in ('booked','confirmed')
      and ((f.answer is null and o.status in ('offered','taken')) or f.answer='gone')
    order by (f.answer is null and o.status='offered') desc, f.created_at desc limit 1);
end
$function$;

-- „Biorę ten termin”. Kto pierwszy, ten ma: blokada kalendarza firmy ustawia chętnych w kolejce, a move_visit_online sprawdza, czy godzina jest nadal wolna.
create function public.take_visit_offer(target_visit_id uuid, target_opening_id uuid, candidates uuid[]) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare item public.visits; declare opening public.visit_openings; declare offer public.visit_offers; declare result jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  select * into item from public.visits where id=target_visit_id;
  if item.id is null then return jsonb_build_object('ok',false,'code','not_found'); end if;
  perform pg_advisory_xact_lock(hashtextextended('visits:'||item.organization_id::text,0));
  select * into item from public.visits where id=target_visit_id for update;
  select * into opening from public.visit_openings where organization_id=item.organization_id and id=target_opening_id for update;
  select * into offer from public.visit_offers where organization_id=item.organization_id and opening_id=target_opening_id and visit_id=item.id for update;
  if opening.id is null or offer.opening_id is null then return jsonb_build_object('ok',false,'code','not_found'); end if;
  -- Drugie kliknięcie tej samej osoby.
  if offer.answer='taken' then return jsonb_build_object('ok',true,'repeated',true,'status',item.status); end if;
  if opening.status<>'offered' or offer.answer is not null or offer.starts_at<=now() then return jsonb_build_object('ok',false,'code','gone'); end if;
  if item.status not in ('booked','confirmed') or item.starts_at<=offer.starts_at then return jsonb_build_object('ok',false,'code','closed'); end if;
  result := public.move_visit_online(item.id,offer.starts_at,offer.ends_at,candidates);
  if not coalesce((result->>'ok')::boolean,false) then
    if result->>'code'='slot_taken' then
      update public.visit_offers set answer='gone' where opening_id=offer.opening_id and visit_id=offer.visit_id;
      return jsonb_build_object('ok',false,'code','gone');
    end if;
    return result;
  end if;
  -- Firma sama zaproponowała tę godzinę potwierdzonemu klientowi, więc nie musi jej drugi raz zatwierdzać.
  update public.visits set status='booked', wants_earlier=false where id=item.id;
  update public.visit_offers set answer='taken' where opening_id=offer.opening_id and visit_id=offer.visit_id;
  update public.visit_openings set status='taken', taken_visit_id=item.id, taken_at=now(), recovered_gr=case when cause='cancelled' then item.price_gr end where id=opening.id;
  return result||jsonb_build_object('status','booked','recovered_gr',case when opening.cause='cancelled' then item.price_gr end,'cause',opening.cause);
end
$function$;

revoke all on function asystent_private.waiting_for_slot(uuid,timestamptz,uuid), asystent_private.open_freed_slot(public.visits,text), asystent_private.note_freed_slot() from public, anon, authenticated, service_role;
revoke all on function public.offer_freed_slot(uuid), public.claim_visit_opening(), public.send_visit_offers(uuid,jsonb), public.get_visit_offer(uuid), public.take_visit_offer(uuid,uuid,uuid[]) from public, anon, authenticated, service_role;
grant execute on function public.offer_freed_slot(uuid) to authenticated;
grant execute on function public.claim_visit_opening(), public.send_visit_offers(uuid,jsonb), public.get_visit_offer(uuid), public.take_visit_offer(uuid,uuid,uuid[]) to service_role;

notify pgrst, 'reload schema';
