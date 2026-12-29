-- Który kanał przynosi pieniądze: „Instagram przyniósł Ci 4200 zł”.
-- Wizyta zna już rozmowę i ofertę, z których powstała. Brakowało rezerwacji, które klient robi sam z linku wysłanego
-- przez asystenta: teraz zapisujemy przy nich, skąd link otwarto (instagram, facebook, email, plakat…).
-- Tylko nowa kolumna i funkcje. Dotychczasowe wizyty i uprawnienia bez zmian.

alter table public.visits add column came_from text check (came_from ~ '^[a-z]{2,20}$');
comment on column public.visits.came_from is 'Skąd klient otworzył stronę rezerwacji (np. instagram, plakat). Puste, gdy nie wiadomo.';

-- Rezerwacja online: jak w 0100, z zapisem źródła.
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
-- Skąd klient trafił na stronę. Nieznana wartość nigdy nie blokuje rezerwacji.
declare origin text := case when booking->>'came_from' ~ '^[a-z]{2,20}$' then booking->>'came_from' end;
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
    deposit_gr,deposit_kind,deposit_asked_at,deposit_due_on,arrival_time,room_chosen,came_from)
  values(target_organization_id,booking_kind,new_status,known.id,svc.id,slot.resource,left(coalesce(booking->>'title',svc.name,''),160),from_at,to_at,
    nullif(booking->>'people','')::smallint,nullif(booking->>'price_gr','')::integer,left(coalesce(booking->>'address',''),300),left(coalesce(booking->>'client_note',''),1000),
    case when same_person or lower(btrim(known.name))=lower(who) then null else left(who,120) end,
    case when tel is distinct from known.phone then tel end,
    case when mail is distinct from lower(known.email) then mail end,
    'online','new',coalesce((booking->>'wants_earlier')::boolean,false),hash,
    dep,case when dep is not null then cfg.deposit_kind end,case when asks then now() end,case when asks then due end,arrival,booking_kind='stay' and coalesce((booking->>'room_chosen')::boolean,false),origin)
  returning id into new_id;
  return jsonb_build_object('ok',true,'id',new_id,'status',new_status,'resource_id',slot.resource,'deposit',asks);
end
$function$;
revoke all on function public.book_visit_online(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.book_visit_online(uuid,jsonb) to service_role;

-- Odbyte wizyty według kanału, tymi samymi zasadami co visits_summary. Każda wizyta liczy się raz:
-- najpierw rozmowa, potem oferta, potem link, z którego klient sam zarezerwował.
-- Działa z uprawnieniami osoby pytającej, więc obowiązuje RLS. Kwoty w groszach.
create function public.visits_by_channel(target_organization_id uuid, from_at timestamptz, to_at timestamptz)
returns table(channel text, visits bigint, revenue_gr bigint) language sql stable security invoker set search_path=pg_catalog,public
as $function$
  select coalesce(c.channel, qc.channel, nullif(q.channel,'manual'), v.came_from, case v.source when 'online' then 'online' else 'manual' end),
    count(*), coalesce(sum(v.price_gr),0)::bigint
  from public.visits v
    left join public.inbox_cases c on c.organization_id=v.organization_id and c.id=v.inbox_case_id
    left join public.quotes q on q.organization_id=v.organization_id and q.id=v.quote_id
    left join public.inbox_cases qc on qc.organization_id=q.organization_id and qc.id=q.inbox_case_id
  where v.organization_id=target_organization_id and v.kind<>'block' and v.starts_at>=from_at and v.starts_at<to_at
    and (v.status='done' or (v.status in ('booked','confirmed') and v.ends_at<=now()))
  group by 1 order by 3 desc, 2 desc, 1;
$function$;
revoke all on function public.visits_by_channel(uuid,timestamptz,timestamptz) from public, anon, authenticated;
grant execute on function public.visits_by_channel(uuid,timestamptz,timestamptz) to authenticated, service_role;
