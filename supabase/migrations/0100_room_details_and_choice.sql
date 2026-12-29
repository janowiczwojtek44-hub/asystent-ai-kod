/*
 Oferta noclegów, o którą poprosili gospodarze:

 1. Więcej haseł przy pokoju i usłudze: 30 zamiast 12.
 2. Opis każdego z takich samych pokoi („nr 4: widok na staw”) i podpis, który pokój jest na zdjęciu.
 3. Gość może wybrać konkretny pokój z karty, jeśli właściciel na to pozwala.

 Same nowe kolumny, szersze limity i nowe wersje trzech funkcji. Żadnych danych nie usuwamy ani nie przepisujemy.
 Dotychczasowa aplikacja działa z tą bazą bez zmian: pola, których nie wysyła, zostają takie, jakie były.
*/

-- ---------------------------------------------------------------- Więcej haseł

alter table public.booking_services
  drop constraint booking_services_features_check,
  add constraint booking_services_features_check check (cardinality(features) <= 30 and char_length(array_to_string(features,'')) <= 1200);
alter table public.booking_resources
  drop constraint booking_resources_features_check,
  add constraint booking_resources_features_check check (cardinality(features) <= 30 and char_length(array_to_string(features,'')) <= 1200);

-- ---------------------------------------------------------------- Czym różnią się takie same pokoje

alter table public.booking_resources
  -- „widok na staw, parter”. Gdy jest wpisane, goście widzą przy karcie numery pokoi i te opisy.
  add column room_note text not null default '',
  -- Liczy się tylko przy głównym pokoju karty i tylko wtedy, gdy pokoje są opisane.
  add column pick_room boolean not null default true,
  add constraint booking_resources_room_note_check check (char_length(room_note) <= 120);

alter table public.booking_photos
  -- Który z takich samych pokoi widać na zdjęciu. Pusty: zdjęcie dotyczy całej karty.
  add column room_id uuid,
  add constraint booking_photos_room_fkey foreign key (organization_id, room_id) references public.booking_resources(organization_id, id) on delete set null (room_id),
  add constraint booking_photos_room_check check (room_id is null or resource_id is not null);
create index booking_photos_room_idx on public.booking_photos(organization_id, room_id) where room_id is not null;

alter table public.visits
  -- Gość sam wybrał ten pokój. Dopiero wtedy numer jest w jego potwierdzeniu.
  add column room_chosen boolean not null default false,
  add constraint visits_room_chosen_check check (not room_chosen or kind='stay');

-- Po przeniesieniu do innego pokoju to już nie jest wybór gościa.
create function asystent_private.forget_room_choice() returns trigger language plpgsql set search_path=pg_catalog,public
as $function$
begin
  new.room_chosen := false;
  return new;
end
$function$;
create trigger visits_forget_room_choice before update of resource_id on public.visits for each row when (old.room_chosen and new.resource_id is distinct from old.resource_id) execute function asystent_private.forget_room_choice();
revoke all on function asystent_private.forget_room_choice() from public, anon, authenticated;

/*
 Podpisy zdjęć karty. Zdjęcia nadal nie da się przenieść ani podpisać wprost (0093): robi to tylko ta funkcja, dla pokoi z jednej karty.
 marks: [{"number":"4","photos":["…"]}] albo null, gdy podpisy mają zostać bez zmian. joined: pokoje, które właśnie dołączyły;
 ich zdjęcia przechodzą na kartę z podpisem, o ile się mieszczą.
*/
create function asystent_private.sign_room_photos(target_organization_id uuid, card uuid, marks jsonb, joined uuid[])
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare room uuid; declare free integer;
begin
  if not coalesce(asystent_private.can_manage_visits(target_organization_id),false) then raise exception 'Not allowed' using errcode='42501'; end if;
  if marks is not null then
    update public.booking_photos p set room_id=signed.room_id
      from (select q.id, (select r.id from jsonb_array_elements(marks) m join public.booking_resources r on r.organization_id=target_organization_id and (r.id=card or r.twin_of=card) and lower(r.room_number)=lower(btrim(m->>'number'))
              where jsonb_typeof(m->'photos')='array' and (m->'photos') ? q.id::text limit 1) as room_id
            from public.booking_photos q where q.organization_id=target_organization_id and q.resource_id=card) signed
      where p.id=signed.id and p.room_id is distinct from signed.room_id;
  end if;
  foreach room in array coalesce(joined,'{}') loop
    if not exists(select 1 from public.booking_resources r where r.organization_id=target_organization_id and r.id=room and r.twin_of=card) then continue; end if;
    free := 12-(select count(*) from public.booking_photos p where p.organization_id=target_organization_id and p.resource_id=card);
    update public.booking_photos p set resource_id=card, room_id=room, position=least(p.position+1000,9999)
      from (select q.id from public.booking_photos q where q.organization_id=target_organization_id and q.resource_id=room order by q.position, q.created_at, q.id limit greatest(free,0)) moved where p.id=moved.id;
  end loop;
end
$function$;

-- Rozdzielana karta: podpisane zdjęcia idą do swoich pokoi, reszta zostaje przy głównym.
create function asystent_private.share_out_room_photos(target_organization_id uuid, card uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if not coalesce(asystent_private.can_manage_visits(target_organization_id),false) then raise exception 'Not allowed' using errcode='42501'; end if;
  update public.booking_photos p set resource_id=p.room_id, room_id=null from public.booking_resources r
    where p.organization_id=target_organization_id and p.resource_id=card and r.organization_id=p.organization_id and r.id=p.room_id and (r.id=card or r.twin_of=card);
end
$function$;
revoke all on function asystent_private.sign_room_photos(uuid,uuid,jsonb,uuid[]), asystent_private.share_out_room_photos(uuid,uuid) from public, anon;
grant execute on function asystent_private.sign_room_photos(uuid,uuid,jsonb,uuid[]), asystent_private.share_out_room_photos(uuid,uuid) to authenticated;

/*
 Nowa wersja z 0099. Każdy pokój z listy może mieć opis („note”) i zdjęcia („photos”). Klucz, którego brakuje, niczego nie zmienia.
 Rozdzielenie karty dopisuje opis pokoju do jego opisu dla gościa, żeby nie zginął.
*/
create or replace function public.save_room_units(target_organization_id uuid, target_room_id uuid, units jsonb)
returns jsonb language plpgsql security invoker set search_path=pg_catalog,public
as $function$
declare main public.booking_resources; declare keep uuid; declare gone uuid[]; declare ids uuid[]; declare numbers text[]; declare busy record; declare fresh integer; declare removed integer; declare notes text[]; declare joined uuid[]; declare several boolean;
begin
  if not coalesce(asystent_private.can_manage_visits(target_organization_id),false) then raise exception 'Not allowed' using errcode='42501'; end if;
  if units is null or jsonb_typeof(units)<>'array' or jsonb_array_length(units)>40 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  -- Ta sama blokada co przy rezerwacji online: nikt nie zajmie pokoju, który właśnie znika.
  perform pg_advisory_xact_lock(hashtextextended('visits:'||target_organization_id::text,0));
  select * into main from public.booking_resources r where r.organization_id=target_organization_id and r.id=target_room_id for update;
  if main.id is null or main.kind<>'room' or main.twin_of is not null then return jsonb_build_object('ok',false,'code','missing'); end if;

  if jsonb_array_length(units)=0 then
    perform asystent_private.share_out_room_photos(target_organization_id,main.id);
    several := exists(select 1 from public.booking_resources t where t.organization_id=target_organization_id and t.twin_of=main.id);
    update public.booking_resources r set twin_of=null, room_number='', room_note='',
        name=case when several and r.room_number<>'' then left(r.name,79-char_length(r.room_number))||' '||r.room_number else r.name end,
        description=case when r.room_note='' then r.description when r.description='' then r.room_note else left(r.description,1199-char_length(r.room_note))||E'\n'||r.room_note end
      where r.organization_id=target_organization_id and (r.id=main.id or r.twin_of=main.id) and (r.room_number<>'' or r.room_note<>'');
    return jsonb_build_object('ok',true,'id',main.id);
  end if;

  select array_agg(nullif(u.value->>'id','')::uuid order by u.ord), array_agg(btrim(coalesce(u.value->>'number','')) order by u.ord), array_agg(btrim(u.value->>'note') order by u.ord) into ids, numbers, notes
    from jsonb_array_elements(units) with ordinality as u(value,ord);
  if exists(select 1 from unnest(numbers) n where char_length(n) not between 1 and 12) or exists(select 1 from unnest(notes) n where char_length(n)>120) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (select count(distinct lower(n)) from unnest(numbers) n)<cardinality(numbers) then return jsonb_build_object('ok',false,'code','repeated'); end if;
  if (select count(distinct i)<count(i) from unnest(ids) i) then return jsonb_build_object('ok',false,'code','changed'); end if;
  -- Dołączyć można tylko osobny pokój tej samej firmy.
  if exists(select 1 from unnest(ids) i where i is not null and not exists(select 1 from public.booking_resources r where r.organization_id=target_organization_id and r.id=i and r.kind='room'
      and (r.id=main.id or r.twin_of=main.id or (r.twin_of is null and not exists(select 1 from public.booking_resources t where t.organization_id=target_organization_id and t.twin_of=r.id))))) then
    return jsonb_build_object('ok',false,'code','changed'); end if;

  select coalesce(array_agg(r.id),'{}') into joined from public.booking_resources r where r.organization_id=target_organization_id and r.id=any(ids) and r.id<>main.id and r.twin_of is distinct from main.id;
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
      features=main.features, online=main.online, is_active=main.is_active, position=main.position, pick_room=main.pick_room where r.organization_id=target_organization_id and r.id=keep;
    perform asystent_private.hand_over_room_photos(target_organization_id,main.id,keep);
    update public.booking_resources r set twin_of=keep where r.organization_id=target_organization_id and r.twin_of=main.id;
  end if;
  update public.booking_resources r set room_number=u.number, room_note=coalesce(u.note,r.room_note), twin_of=case when r.id<>keep then keep end
    from unnest(ids,numbers,notes) as u(id,number,note) where r.organization_id=target_organization_id and r.id=u.id;
  insert into public.booking_resources(organization_id,kind,name,room_number,room_note,twin_of) select target_organization_id,'room',main.name,u.number,coalesce(u.note,''),keep from unnest(ids,numbers,notes) as u(id,number,note) where u.id is null;
  perform asystent_private.sign_room_photos(target_organization_id,keep,case when exists(select 1 from jsonb_array_elements(units) u where u ? 'photos') then units end,array_remove(joined,keep));
  delete from public.booking_resources r where r.organization_id=target_organization_id and r.id=any(gone);
  get diagnostics removed = row_count;
  -- Usuwać może tylko właściciel albo administrator. Cofamy wtedy całą zmianę.
  if removed<cardinality(gone) then raise exception 'Only managers can remove a room' using errcode='42501'; end if;
  return jsonb_build_object('ok',true,'id',keep);
end
$function$;

-- ---------------------------------------------------------------- Nowe wersje funkcji z 0099

-- Rezerwacja online zapamiętuje, że gość sam wybrał pokój.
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
    deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on,arrival_time,room_chosen)
  values(target_organization_id,booking_kind,new_status,known.id,svc.id,slot.resource,left(coalesce(booking->>'title',svc.name,''),160),from_at,to_at,
    nullif(booking->>'people','')::smallint,nullif(booking->>'price_gr','')::integer,left(coalesce(booking->>'address',''),300),left(coalesce(booking->>'client_note',''),1000),
    case when same_person or lower(btrim(known.name))=lower(who) then null else left(who,120) end,
    case when tel is distinct from known.phone then tel end,
    case when mail is distinct from lower(known.email) then mail end,
    'online','new',coalesce((booking->>'wants_earlier')::boolean,false),hash,
    dep,case when dep is not null then cfg.deposit_kind end,case when asks then now() end,case when asks then due end,arrival,booking_kind='stay' and coalesce((booking->>'room_chosen')::boolean,false))
  returning id into new_id;
  return jsonb_build_object('ok',true,'id',new_id,'status',new_status,'resource_id',slot.resource,'deposit',asks);
end
$function$;

-- Dane do wiadomości: opis pokoju i to, czy wybrał go gość.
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
      -- Numer pokoju widzi właściciel, a gość tylko wtedy, gdy sam ten pokój wybrał.
      'roomNumber',nullif(r.room_number,''),'roomNote',nullif(r.room_note,''),'roomChosen',item.room_chosen,'arrival',to_char(item.arrival_time,'HH24:MI')),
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
