/*
 Dwie funkcje dla noclegów, obie do włączenia przez właściciela:

 1. Kilka takich samych pokoi. Gość widzi jedną kartę „Pokój dwuosobowy”, a właściciel ma w kalendarzu prawdziwy
    numer pokoju. Każdy pokój nadal jest osobnym wierszem, więc grafik, „wolne” i ochrona przed podwójną rezerwacją
    działają bez zmian. Bliźniacze pokoje wskazują na główny (twin_of) i przejmują po nim nazwę, cenę i opis.
 2. Godzina przyjazdu gościa: pytamy o nią przy rezerwacji, gość może ją potem zmienić na swojej stronie.

 Same nowe kolumny, wyzwalacze i nowe wersje czterech funkcji. Żadnych danych nie usuwamy ani nie przepisujemy.
*/

-- ---------------------------------------------------------------- Takie same pokoje

alter table public.booking_resources
  -- Numer, który widzi tylko firma: „4”, „12A”, „poddasze”.
  add column room_number text not null default '',
  -- Główny pokój z tej samej karty. Pusty: ten pokój jest osobną kartą (albo główną dla innych).
  add column twin_of uuid,
  add constraint booking_resources_room_number_check check (char_length(room_number) <= 12),
  add constraint booking_resources_twin_check check (twin_of is null or (twin_of<>id and kind='room')),
  add constraint booking_resources_twin_fkey foreign key (organization_id, twin_of) references public.booking_resources(organization_id, id) on delete set null (twin_of);
create index booking_resources_twin_idx on public.booking_resources(organization_id, twin_of) where twin_of is not null;

-- Bliźniaczy pokój zawsze ma dane głównego, więc żaden ekran nie musi o tym pamiętać.
create function asystent_private.follow_main_room() returns trigger language plpgsql set search_path=pg_catalog,public
as $function$
declare main public.booking_resources;
begin
  select * into main from public.booking_resources r where r.organization_id=new.organization_id and r.id=new.twin_of;
  if main.id is null then raise exception 'Main room not found' using errcode='23503'; end if;
  if main.kind<>'room' or main.twin_of is not null or exists(select 1 from public.booking_resources r where r.organization_id=new.organization_id and r.twin_of=new.id) then
    raise exception 'Identical rooms need one main room' using errcode='23514'; end if;
  new.kind := main.kind; new.name := main.name; new.description := main.description; new.tone := main.tone; new.capacity := main.capacity;
  new.price_gr := main.price_gr; new.deposit_gr := main.deposit_gr; new.features := main.features; new.online := main.online; new.is_active := main.is_active; new.position := main.position;
  return new;
end
$function$;
create trigger booking_resources_follow before insert or update on public.booking_resources for each row when (new.twin_of is not null) execute function asystent_private.follow_main_room();

create function asystent_private.pass_to_twin_rooms() returns trigger language plpgsql set search_path=pg_catalog,public
as $function$
begin
  update public.booking_resources set updated_at=now() where organization_id=new.organization_id and twin_of=new.id;
  return null;
end
$function$;
create trigger booking_resources_pass after update of name, description, tone, capacity, price_gr, deposit_gr, features, online, is_active, position on public.booking_resources
  for each row when (new.twin_of is null and new.kind='room') execute function asystent_private.pass_to_twin_rooms();

-- „Wolne” usuniętej osoby albo pokoju znika razem z nimi. Dotąd traciło przypisanie, a wolne bez przypisania zamyka całą firmę.
create function asystent_private.drop_resource_blocks() returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  delete from public.visits where organization_id=old.organization_id and resource_id=old.id and kind='block';
  return old;
end
$function$;
create trigger booking_resources_drop_blocks before delete on public.booking_resources for each row execute function asystent_private.drop_resource_blocks();
revoke all on function asystent_private.follow_main_room(), asystent_private.pass_to_twin_rooms(), asystent_private.drop_resource_blocks() from public, anon, authenticated;

-- Zdjęcia karty przechodzą na bliźniaczy pokój, gdy znika numer, przy którym były zapisane. Poza tym zdjęcia nie da się przenieść (0093).
create function asystent_private.hand_over_room_photos(target_organization_id uuid, from_room uuid, to_room uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if not coalesce(asystent_private.can_manage_visits(target_organization_id),false) then raise exception 'Not allowed' using errcode='42501'; end if;
  if (select count(*) from public.booking_resources r where r.organization_id=target_organization_id and r.kind='room' and r.id in (from_room,to_room))<>2 then raise exception 'Rooms not found' using errcode='23503'; end if;
  -- Zdjęcia z czasu, gdy ten pokój był osobną kartą, idą na koniec.
  update public.booking_photos p set position=least(p.position+1000,9999) where p.organization_id=target_organization_id and p.resource_id=to_room;
  update public.booking_photos p set resource_id=to_room where p.organization_id=target_organization_id and p.resource_id=from_room;
end
$function$;
revoke all on function asystent_private.hand_over_room_photos(uuid,uuid,uuid) from public, anon;
grant execute on function asystent_private.hand_over_room_photos(uuid,uuid,uuid) to authenticated;

/*
 Numery pokoi z jednej karty: [{"id":"…","number":"3"},{"number":"4"}]. Pozycja bez id to nowy pokój, z id spoza karty: dołączany
 istniejący pokój. Numer, którego brakuje na liście, znika, o ile nie czeka na niego żaden gość. Pusta lista rozdziela
 kartę na osobne pokoje. Działa z uprawnieniami osoby, która zapisuje (RLS).
*/
create function public.save_room_units(target_organization_id uuid, target_room_id uuid, units jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $function$
declare main public.booking_resources; declare keep uuid; declare gone uuid[]; declare ids uuid[]; declare numbers text[]; declare busy record; declare fresh integer; declare removed integer;
begin
  if not coalesce(asystent_private.can_manage_visits(target_organization_id),false) then raise exception 'Not allowed' using errcode='42501'; end if;
  if units is null or jsonb_typeof(units)<>'array' or jsonb_array_length(units)>40 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  -- Ta sama blokada co przy rezerwacji online: nikt nie zajmie pokoju, który właśnie znika.
  perform pg_advisory_xact_lock(hashtextextended('visits:'||target_organization_id::text,0));
  select * into main from public.booking_resources r where r.organization_id=target_organization_id and r.id=target_room_id for update;
  if main.id is null or main.kind<>'room' or main.twin_of is not null then return jsonb_build_object('ok',false,'code','missing'); end if;

  if jsonb_array_length(units)=0 then
    update public.booking_resources r set twin_of=null, room_number='', name=left(r.name,79-char_length(r.room_number))||' '||r.room_number
      where r.organization_id=target_organization_id and (r.id=main.id or r.twin_of=main.id) and r.room_number<>''
        and exists(select 1 from public.booking_resources t where t.organization_id=target_organization_id and t.twin_of=main.id);
    update public.booking_resources r set room_number='' where r.organization_id=target_organization_id and r.id=main.id and r.room_number<>'';
    return jsonb_build_object('ok',true,'id',main.id);
  end if;

  select array_agg(nullif(u.value->>'id','')::uuid order by u.ord), array_agg(btrim(coalesce(u.value->>'number','')) order by u.ord) into ids, numbers
    from jsonb_array_elements(units) with ordinality as u(value,ord);
  if exists(select 1 from unnest(numbers) n where char_length(n) not between 1 and 12) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (select count(distinct lower(n)) from unnest(numbers) n)<cardinality(numbers) then return jsonb_build_object('ok',false,'code','repeated'); end if;
  if (select count(distinct i)<count(i) from unnest(ids) i) then return jsonb_build_object('ok',false,'code','changed'); end if;
  -- Dołączyć można tylko osobny pokój tej samej firmy.
  if exists(select 1 from unnest(ids) i where i is not null and not exists(select 1 from public.booking_resources r where r.organization_id=target_organization_id and r.id=i and r.kind='room'
      and (r.id=main.id or r.twin_of=main.id or (r.twin_of is null and not exists(select 1 from public.booking_resources t where t.organization_id=target_organization_id and t.twin_of=r.id))))) then
    return jsonb_build_object('ok',false,'code','changed'); end if;

  select coalesce(array_agg(r.id),'{}') into gone from public.booking_resources r
    where r.organization_id=target_organization_id and (r.id=main.id or r.twin_of=main.id) and array_position(ids,r.id) is null;
  select r.room_number as number, count(*) as stays into busy from public.visits v join public.booking_resources r on r.organization_id=v.organization_id and r.id=v.resource_id
    where v.organization_id=target_organization_id and v.resource_id=any(gone) and v.kind<>'block' and v.status in ('pending','booked','confirmed') and v.ends_at>now()
    group by r.id, r.room_number order by r.room_number limit 1;
  if found then return jsonb_build_object('ok',false,'code','busy','number',busy.number,'stays',busy.stays); end if;
  -- Znika numer głównego pokoju: kartę przejmuje następny. Gdy zostają same nowe numery, główny pokój dostaje pierwszy z nich.
  keep := main.id;
  if array_position(ids,main.id) is null then
    select i into keep from unnest(ids) with ordinality as u(i,ord) where i is not null order by exists(select 1 from public.booking_resources r where r.organization_id=target_organization_id and r.id=i and r.twin_of=main.id) desc, ord limit 1;
    if keep is null then keep := main.id; ids[1] := main.id; gone := array_remove(gone,main.id); end if;
  end if;
  select count(*) into fresh from unnest(ids) i where i is null;
  if fresh>0 and fresh+(select count(*) from public.booking_resources r where r.organization_id=target_organization_id)-cardinality(gone)>100 then return jsonb_build_object('ok',false,'code','too_many'); end if;

  if keep<>main.id then
    update public.booking_resources r set twin_of=null, name=main.name, description=main.description, tone=main.tone, capacity=main.capacity, price_gr=main.price_gr, deposit_gr=main.deposit_gr,
      features=main.features, online=main.online, is_active=main.is_active, position=main.position where r.organization_id=target_organization_id and r.id=keep;
    perform asystent_private.hand_over_room_photos(target_organization_id,main.id,keep);
    update public.booking_resources r set twin_of=keep where r.organization_id=target_organization_id and r.twin_of=main.id;
  end if;
  update public.booking_resources r set room_number=u.number, twin_of=case when r.id<>keep then keep end
    from unnest(ids,numbers) as u(id,number) where r.organization_id=target_organization_id and r.id=u.id;
  insert into public.booking_resources(organization_id,kind,name,room_number,twin_of) select target_organization_id,'room',main.name,u.number,keep from unnest(ids,numbers) as u(id,number) where u.id is null;
  delete from public.booking_resources r where r.organization_id=target_organization_id and r.id=any(gone);
  get diagnostics removed = row_count;
  -- Usuwać może tylko właściciel albo administrator. Cofamy wtedy całą zmianę.
  if removed<cardinality(gone) then raise exception 'Only managers can remove a room' using errcode='42501'; end if;
  return jsonb_build_object('ok',true,'id',keep);
end
$function$;
revoke all on function public.save_room_units(uuid,uuid,jsonb) from public, anon;
grant execute on function public.save_room_units(uuid,uuid,jsonb) to authenticated;

-- ---------------------------------------------------------------- Godzina przyjazdu

alter table public.booking_settings
  add column ask_arrival boolean not null default false,
  -- Najpóźniejsza godzina do wyboru. Późniejszy przyjazd gość uzgadnia telefonicznie.
  add column arrival_until time not null default '21:00',
  -- Telefon na dzień przyjazdu. Pusty: numer z danych firmy.
  add column arrival_phone text not null default '',
  add constraint booking_settings_arrival_phone_check check (arrival_phone='' or arrival_phone ~ '^\+[1-9][0-9]{7,14}$');

alter table public.visits
  add column arrival_time time,
  add constraint visits_arrival_check check (arrival_time is null or kind='stay'),
  -- Nowy powód, żeby zajrzeć do pobytu: gość zmienił godzinę przyjazdu.
  drop constraint visits_attention_check,
  add constraint visits_attention_check check (attention in ('new','cancelled','moved','arrival'));

-- ---------------------------------------------------------------- Nowe wersje funkcji z 0093

-- Rezerwacja online zapisuje godzinę przyjazdu, a gdy firma o nią pyta, bez godziny jej nie przyjmie.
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
-- Godzina przyjazdu gościa. Dotyczy tylko noclegów.
declare arrival time := case when booking->>'kind'='stay' then nullif(booking->>'arrival','')::time end;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if booking_kind not in ('visit','stay') or from_at is null or to_at is null or to_at<=from_at or who is null or who='' or (tel is null and mail is null) then
    return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into cfg from public.booking_settings where organization_id=target_organization_id;
  if cfg.organization_id is null or not cfg.online_enabled or not asystent_private.visits_enabled(target_organization_id) then
    return jsonb_build_object('ok',false,'code','offline'); end if;
  if booking_kind='stay' and cfg.ask_arrival and arrival is null then return jsonb_build_object('ok',false,'code','arrival_required'); end if;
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
    deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on,arrival_time)
  values(target_organization_id,booking_kind,new_status,known.id,svc.id,slot.resource,left(coalesce(booking->>'title',svc.name,''),160),from_at,to_at,
    nullif(booking->>'people','')::smallint,nullif(booking->>'price_gr','')::integer,left(coalesce(booking->>'address',''),300),left(coalesce(booking->>'client_note',''),1000),
    case when same_person or lower(btrim(known.name))=lower(who) then null else left(who,120) end,
    case when tel is distinct from known.phone then tel end,
    case when mail is distinct from lower(known.email) then mail end,
    'online','new',coalesce((booking->>'wants_earlier')::boolean,false),hash,
    dep,case when dep is not null then cfg.deposit_kind end,case when asks then now() end,case when asks then due end,arrival)
  returning id into new_id;
  return jsonb_build_object('ok',true,'id',new_id,'status',new_status,'resource_id',slot.resource,'deposit',asks);
end
$function$;

-- Dane do wiadomości: godzina przyjazdu, telefon na dzień przyjazdu i numer pokoju dla właściciela.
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
      'priceGr',item.price_gr,'priceFrom',coalesce(sv.price_from and sv.price_gr is not distinct from item.price_gr,false),'address',item.address,'clientName',coalesce(item.contact_name,c.name),'place',sv.place,'prepNote',coalesce(sv.prep_note,''),'resource',r.name,'resourceKind',r.kind,
      -- Numer pokoju jest dla właściciela. Wiadomości do gościa go nie pokazują.
      'roomNumber',nullif(r.room_number,''),'arrival',to_char(item.arrival_time,'HH24:MI')),
    'deposit',asystent_private.deposit_json(item),
    -- Dane do wpłaty tylko wtedy, gdy rezerwacja na nią czeka.
    'pay',case when item.status='pending' and item.deposit_asked_at is not null and item.deposit_paid_at is null
      then jsonb_build_object('account',s.pay_account,'name',coalesce(nullif(s.pay_name,''),p.business_name,''),'blik',s.pay_blik) end,
    'settings',jsonb_build_object('trade',s.trade,'slug',case when s.online_enabled then s.slug end,'cancelWindowH',s.cancel_window_h,'signature',s.signature,'rules',s.rules,'depositTerms',s.deposit_terms,'askArrival',s.ask_arrival,'arrivalPhone',nullif(s.arrival_phone,'')),
    'business',jsonb_build_object('name',p.business_name,'address',p.address,'phone',p.phone,'reviewUrl',p.google_review_url))
  from public.booking_settings s
  left join public.clients c on c.organization_id=item.organization_id and c.id=item.client_id
  left join public.booking_services sv on sv.organization_id=item.organization_id and sv.id=item.service_id
  left join public.booking_resources r on r.organization_id=item.organization_id and r.id=item.resource_id
  left join public.business_profiles p on p.organization_id=item.organization_id
  where s.organization_id=item.organization_id;
$function$;

-- Poranny plan dnia: goście w kolejności przyjazdu, z numerem pokoju.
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

-- Ekran Start: godzina przyjazdu i numer pokoju.
create or replace function public.day_overview(target_organization_id uuid, target_day date)
returns jsonb language sql stable security invoker set search_path=pg_catalog,public
as $function$
  with t as (
    select target_day::timestamp at time zone 'Europe/Warsaw' as from_at, (target_day+1)::timestamp at time zone 'Europe/Warsaw' as to_at, (target_day+2)::timestamp at time zone 'Europe/Warsaw' as next_at
  ), list as (
    select v.id, v.kind, v.status, v.title, v.starts_at, v.ends_at, v.people, v.address, v.attention, v.cancelled_by, v.wants_earlier, coalesce(v.contact_name,c.name,'') as who,
      coalesce(v.contact_email,c.email) is not null as has_email,
      v.kind<>'block' and v.status in ('booked','confirmed') and coalesce(v.contact_phone,c.phone) is not null and not coalesce(c.reminders_off,false) and coalesce(v.remind_day_at,v.remind_soon_at) is null as remindable, coalesce(r.name,'') as resource, coalesce(r.room_number,'') as room_number, to_char(v.arrival_time,'HH24:MI') as arrival, case when v.kind='stay' then r.tone else sv.tone end as tone,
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

notify pgrst,'reload schema';
