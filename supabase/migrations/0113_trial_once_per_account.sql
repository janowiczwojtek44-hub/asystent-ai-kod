/*
 Jedna próba na jedno konto z wiadomościami i AI dla firmy administratora.

 Próba była już jedna na użytkownika, firmę i e-mail. Nowy, choćby zmyślony adres dawał jednak kolejną, i to z dolarem na AI. Od teraz:
 - ta sama skrzynka, strona na Facebooku albo numer WhatsApp korzysta z AI w próbie tylko raz. W free_trial_account_claims zostaje skrót SHA-256, bez adresu i numeru,
   i firma, która podłączyła konto pierwsza. Skrót zostaje po usunięciu firmy (organization_id robi się puste),
 - bez podłączonego konta próba ma 30 odpowiedzi (0,10 USD) zamiast 300. Podłączenie odblokowuje resztę od razu,
 - próby nadanej ręcznie przez administratora te dwie zasady nie dotyczą, a plan płatny nie patrzy na nie wcale,
 - firma, której właścicielem jest administrator systemu, pisze na kluczu serwera z limitem jak w Komplecie: 5 USD i 1200 odpowiedzi miesięcznie.

 Niczego nie usuwamy. Nowa tabela ma RLS bez polityk, więc czyta ją tylko serwer. Firmom, które próbę już miały, dopisujemy ich obecne konta.
 „locked” w odpowiedzi ai_allowance i get_ai_allowance: connect (podłącz konto) albo reused (konto miało już próbę w innej firmie).
*/
do $preflight$
begin
  if to_regprocedure('asystent_private.ai_allowance(uuid)') is null then raise exception '0113 requires 0112_ai_budget_and_trial'; end if;
end
$preflight$;

create table public.free_trial_account_claims (
  account_hash text primary key check (account_hash ~ '^[0-9a-f]{64}$'),
  organization_id uuid references public.organizations(id) on delete set null,
  claimed_at timestamptz not null default now()
);
create index free_trial_account_claims_organization_idx on public.free_trial_account_claims(organization_id);
alter table public.free_trial_account_claims enable row level security;
alter table public.free_trial_account_claims force row level security;
revoke all on public.free_trial_account_claims from public,anon,authenticated;
grant all on public.free_trial_account_claims to service_role;

/** Skróty kont, z których firma teraz odbiera wiadomości: skrzynki, wybrana strona na Facebooku (razem z Instagramem) i numer WhatsApp. */
create function asystent_private.trial_account_hashes(target_organization_id uuid) returns setof text
language sql stable security definer set search_path=pg_catalog,public as $function$
  select asystent_private.free_trial_email_hash(i.provider_account_email) from public.organization_integrations i
    where i.organization_id=target_organization_id and i.connection_status='connected' and i.provider in ('google_gmail','imap_mail','microsoft_outlook') and i.provider_account_email like '%_@_%'
  union
  select encode(sha256(convert_to('meta:'||i.selected_meta_page_id,'UTF8')),'hex') from public.organization_integrations i
    where i.organization_id=target_organization_id and i.connection_status='connected' and i.provider='meta' and i.selected_meta_page_id<>''
  union
  select encode(sha256(convert_to('whatsapp:'||n.phone_number_id,'UTF8')),'hex') from public.organization_whatsapp_numbers n
    join public.organization_integrations i on i.organization_id=n.organization_id and i.provider='whatsapp' and i.connection_status='connected'
    where n.organization_id=target_organization_id;
$function$;

/** Co wstrzymuje pełną próbę: reused, connect albo nic (null). */
create function asystent_private.trial_lock(target_organization_id uuid) returns text
language sql stable security definer set search_path=pg_catalog,public as $function$
  select case
    when exists(select 1 from asystent_private.trial_account_hashes(target_organization_id) h(account_hash) join public.free_trial_account_claims c using (account_hash)
      where c.organization_id is distinct from target_organization_id) then 'reused'
    when not exists(select 1 from public.free_trial_account_claims c where c.organization_id=target_organization_id) then 'connect' end;
$function$;

/** Zapisuje konta firmy, która jest na próbie. Kto pierwszy podłączył konto, ten ma z nim próbę. */
create function asystent_private.claim_trial_accounts(target_organization_id uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $function$
begin
  if not exists(select 1 from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
      where a.organization_id=target_organization_id and p.is_trial and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())) then return; end if;
  insert into public.free_trial_account_claims(account_hash,organization_id)
    select h,target_organization_id from asystent_private.trial_account_hashes(target_organization_id) h order by h on conflict (account_hash) do nothing;
  -- Podłączenie konta odblokowuje resztę odpowiedzi, a odłączenie użytego już konta zdejmuje blokadę: wiadomości nie czekają do jutra.
  perform asystent_private.wake_inbox_queue(target_organization_id);
end
$function$;
create function asystent_private.claim_trial_accounts_after_change() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $function$
begin
  if tg_op='DELETE' then perform asystent_private.claim_trial_accounts(old.organization_id); else perform asystent_private.claim_trial_accounts(new.organization_id); end if;
  return null;
end
$function$;
create trigger claim_trial_accounts after insert or delete or update of connection_status,provider_account_email,selected_meta_page_id on public.organization_integrations
  for each row execute function asystent_private.claim_trial_accounts_after_change();
create trigger claim_trial_accounts after insert or delete or update of phone_number_id on public.organization_whatsapp_numbers
  for each row execute function asystent_private.claim_trial_accounts_after_change();
-- Konto podłączone przed startem próby.
create trigger claim_trial_accounts after insert on public.system_admin_package_assignments
  for each row execute function asystent_private.claim_trial_accounts_after_change();

-- Firmy, które próbę już miały: ich obecne konta nie dadzą drugiej w nowej firmie.
insert into public.free_trial_account_claims(account_hash,organization_id,claimed_at)
  select h.account_hash,c.organization_id,c.started_at from public.free_trial_claims c cross join lateral asystent_private.trial_account_hashes(c.organization_id) h(account_hash)
  where c.organization_id is not null order by c.started_at on conflict (account_hash) do nothing;

create or replace function asystent_private.ai_allowance(target_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare plan record; spent numeric; wanted text; locked text; budget numeric; answers integer;
begin
  select p.name,coalesce(p.monthly_cost_limit_usd,0) as budget,coalesce(p.ai_answers,0) as answers,p.is_trial,a.starts_at,a.ends_at,
      exists(select 1 from public.system_admins s where s.user_id=a.assigned_by) as by_admin into plan
    from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
    where a.organization_id=target_organization_id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
      and (a.user_id is null or exists(select 1 from public.organization_members m where m.organization_id=a.organization_id and m.user_id=a.user_id))
    order by p.is_trial, p.monthly_cost_limit_usd desc nulls last, a.starts_at desc limit 1;

  -- Firma administratora systemu nie kupuje planu, więc ma stały limit, taki jak w Komplecie.
  if plan.name is null and exists(select 1 from public.system_admins s join public.organization_members m on m.user_id=s.user_id where m.organization_id=target_organization_id and m.role='owner') then
    select 'Firma administratora'::text as name,5::numeric as budget,1200 as answers,false as is_trial,asystent_private.ai_month_start() as starts_at,null::timestamptz as ends_at,true as by_admin into plan;
  end if;

  if plan.name is not null then
    wanted:=case when plan.is_trial then 'trial' else 'platform' end;
    if plan.is_trial and not plan.by_admin then locked:=asystent_private.trial_lock(target_organization_id); end if;
    budget:=case locked when 'reused' then 0 when 'connect' then least(plan.budget,0.10) else plan.budget end;
    answers:=case locked when 'reused' then 0 when 'connect' then least(plan.answers,30) else plan.answers end;
    -- Plan liczymy od pierwszego dnia miesiąca, próbę od jej początku. Udane zapytanie, przy którym dostawca nie podał ceny, liczymy z górką, żeby budżet nie miał dziury.
    select coalesce(sum(coalesce(u.provider_cost_usd,case when u.status='succeeded' then 0.003 else 0 end)),0) into spent
      from public.ai_usage u where u.organization_id=target_organization_id and u.ai_source=wanted
        and u.created_at>=case when plan.is_trial then plan.starts_at else asystent_private.ai_month_start() end;
    return jsonb_build_object('source',wanted,'plan',plan.name,'budget',budget,'spent',spent,'limit',answers,
      'used',case when budget>0 then least(answers,floor(answers*spent/budget))::integer else 0 end,'locked',locked,
      'resetsAt',case when not plan.is_trial then asystent_private.ai_month_start(1) end,'startsAt',plan.starts_at,'endsAt',plan.ends_at);
  end if;

  -- Dostęp nadany ręcznie przez administratora albo firma, w której administrator tylko pomaga: AI działa tylko na kluczu firmy.
  if exists(select 1 from public.user_feature_overrides o join public.organization_members m on m.organization_id=o.organization_id and m.user_id=o.user_id and m.role in ('owner','admin')
        where o.organization_id=target_organization_id and o.feature_key='ai_generation' and o.enabled and o.starts_at<=now() and (o.ends_at is null or o.ends_at>now()))
    or exists(select 1 from public.organization_feature_entitlements e
        where e.organization_id=target_organization_id and e.feature_key='ai_generation' and e.enabled and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now()))
    or exists(select 1 from public.system_admins s join public.organization_members m on m.user_id=s.user_id where m.organization_id=target_organization_id) then
    return jsonb_build_object('source','manual');
  end if;
  return jsonb_build_object('source','none');
end
$function$;

/** Pilnuje budżetu przy każdej rezerwacji. Nazwy błędów czyta serwer, więc nie zmieniaj ich bez zmiany w src/lib/ai/budget.mjs. */
create or replace function asystent_private.require_ai_budget(target_organization_id uuid, wanted_source text) returns void
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare a jsonb := asystent_private.ai_allowance(target_organization_id); waiting numeric;
begin
  if wanted_source='own' then
    if a->>'source'='none' then raise exception 'ai_plan_required' using errcode='P0001'; end if;
    return;
  end if;
  if a->>'source'<>wanted_source then raise exception 'ai_plan_required' using errcode='P0001'; end if;
  if a->>'locked'='reused' then raise exception 'ai_trial_reused' using errcode='P0001'; end if;
  select coalesce(sum(r.reserved_cost_usd),0) into waiting from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.ai_source=wanted_source and r.status='pending' and r.expires_at>now();
  if (a->>'budget')::numeric<=0 then raise exception 'ai_not_in_plan' using errcode='P0001'; end if;
  if (a->>'spent')::numeric+waiting>=(a->>'budget')::numeric then
    if a->>'locked'='connect' then raise exception 'ai_trial_connect' using errcode='P0001'; end if;
    if wanted_source='trial' then raise exception 'ai_trial_limit' using errcode='P0001'; end if;
    raise exception 'ai_budget_reached' using errcode='P0001';
  end if;
  if wanted_source='trial' and asystent_private.trial_pool_spent()>=asystent_private.trial_pool_usd() then raise exception 'ai_trial_pool' using errcode='P0001'; end if;
end
$function$;

do $grants$
declare name text;
begin
  foreach name in array array['asystent_private.trial_account_hashes(uuid)','asystent_private.trial_lock(uuid)','asystent_private.claim_trial_accounts(uuid)','asystent_private.claim_trial_accounts_after_change()',
    'asystent_private.ai_allowance(uuid)','asystent_private.require_ai_budget(uuid,text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated',name);
  end loop;
end
$grants$;
