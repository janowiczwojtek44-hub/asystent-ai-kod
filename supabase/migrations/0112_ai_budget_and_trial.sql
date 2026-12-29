/*
 AI w cenie planu i 14-dniowa próba.

 Do tej pory każda firma łączyła własne, darmowe konto AI. Teraz AI działa od razu, na jednym kluczu serwera, a jego koszt jest w cenie planu.
 Baza pilnuje, żeby żadna firma nie wydała więcej, niż obejmuje jej plan albo próba.

 - system_admin_packages.monthly_cost_limit_usd (kolumna już była): ile dolarów miesięcznie może wydać firma. 0 = bez AI. W próbie to kwota jednorazowa.
   ai_answers: to samo dla klienta, w odpowiedziach, bo dolarów mu nie pokazujemy,
 - ai_usage.ai_source i ai_usage_reservations.(ai_source, provider, model): kto płaci za zapytanie (own: firma swoim kluczem, platform: plan, trial: próba),
 - ai_allowance: jedna odpowiedź na pytanie „czy AI może teraz pisać dla tej firmy” (plan, próba, ręczny dostęp albo nic). get_ai_allowance: to samo dla klienta, bez kwot,
 - reserve_ai_usage i reserve_scheduled_ai_usage sprawdzają budżet. Błąd nazywa się inaczej niż „25 naraz” (54000), bo tamten kolejka ponawia w kółko,
 - store_scheduled_ai_suggestions zapisuje koszt pomysłów na posty z rezerwacji. Wcześniej brała go z ustawień własnego klucza, więc przy wspólnym kluczu by przepadał,
 - próba trwa 14 dni i ma jednorazowo 1 dolara na AI, czyli około 300 odpowiedzi. Wszystkie próby razem mogą wydać dziennie 2 dolary (trial_pool_usd),
   żeby ktoś, kto założy dużo kont, nie wyczyścił konta AI. Trzy dni przed końcem wychodzi jeden e-mail (system_admin_package_assignments.reminded_at),
 - po próbie albo planie wiadomości przychodzą jeszcze 30 dni, tylko AI nie pisze. Właściciel może to zatrzymać (collect_stopped_at).

 Niczego nie usuwamy. Zmieniamy dane tylko w cennikach pakietów (budżet, liczba odpowiedzi, opis próby). RLS bez zmian: nowe funkcje z kwotami są tylko dla serwera.
*/
alter table public.system_admin_packages add column ai_answers integer check (ai_answers is null or ai_answers between 0 and 100000);
alter table public.system_admin_package_assignments add column reminded_at timestamptz, add column collect_stopped_at timestamptz;
alter table public.ai_usage add column ai_source text check (ai_source is null or ai_source in ('own','platform','trial'));
alter table public.ai_usage_reservations add column ai_source text check (ai_source is null or ai_source in ('own','platform','trial')),
  add column provider text, add column model text;
-- Dzienny limit wszystkich prób liczymy ze wszystkich firm naraz.
create index ai_usage_trial_pool_idx on public.ai_usage(created_at desc) where ai_source='trial';

-- Budżety w planach, które już są. Pakiet bez pisania przez AI ma zero, pakiet z postami większy.
update public.system_admin_packages set ai_answers=case when not ('ai_generation'=any(feature_keys)) then 0 when 'social_publish'=any(feature_keys) then 1200 else 800 end,
    monthly_cost_limit_usd=case when not ('ai_generation'=any(feature_keys)) then 0 when 'social_publish'=any(feature_keys) then 5 else 3 end
  where not is_trial and monthly_cost_limit_usd is null;
update public.system_admin_packages set package_key='trial', monthly_cost_limit_usd=1, ai_answers=300, daily_request_limit=null, monthly_request_limit=null, daily_token_limit=null, monthly_token_limit=null,
    offer_description='14 dni pełnego dostępu do wszystkich funkcji, bez zobowiązań.' where is_trial;

/** Pierwszy dzień miesiąca o północy w Polsce: wtedy odnawia się limit AI. */
create function asystent_private.ai_month_start(months_ahead integer default 0) returns timestamptz
language sql stable set search_path=pg_catalog as $function$
  select (date_trunc('month',now() at time zone 'Europe/Warsaw')+make_interval(months=>months_ahead)) at time zone 'Europe/Warsaw';
$function$;

/** Ile dolarów dziennie mogą wydać wszystkie próby razem. */
create function asystent_private.trial_pool_usd() returns numeric language sql immutable set search_path=pg_catalog as $function$ select 2.0; $function$;
/** Ile już dziś wydały (doba polska). */
create function asystent_private.trial_pool_spent() returns numeric
language sql stable security definer set search_path=pg_catalog,public as $function$
  select coalesce(sum(coalesce(u.provider_cost_usd,case when u.status='succeeded' then 0.003 else 0 end)),0) from public.ai_usage u
    where u.ai_source='trial' and u.created_at>=date_trunc('day',now() at time zone 'Europe/Warsaw') at time zone 'Europe/Warsaw';
$function$;

create function asystent_private.ai_allowance(target_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare plan record; spent numeric; wanted text;
begin
  select p.name,coalesce(p.monthly_cost_limit_usd,0) as budget,coalesce(p.ai_answers,0) as answers,p.is_trial,a.starts_at,a.ends_at into plan
    from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
    where a.organization_id=target_organization_id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
      and (a.user_id is null or exists(select 1 from public.organization_members m where m.organization_id=a.organization_id and m.user_id=a.user_id))
    order by p.is_trial, p.monthly_cost_limit_usd desc nulls last, a.starts_at desc limit 1;

  if plan.name is not null then
    wanted:=case when plan.is_trial then 'trial' else 'platform' end;
    -- Plan liczymy od pierwszego dnia miesiąca, próbę od jej początku. Udane zapytanie, przy którym dostawca nie podał ceny, liczymy z górką, żeby budżet nie miał dziury.
    select coalesce(sum(coalesce(u.provider_cost_usd,case when u.status='succeeded' then 0.003 else 0 end)),0) into spent
      from public.ai_usage u where u.organization_id=target_organization_id and u.ai_source=wanted
        and u.created_at>=case when plan.is_trial then plan.starts_at else asystent_private.ai_month_start() end;
    return jsonb_build_object('source',wanted,'plan',plan.name,'budget',plan.budget,'spent',spent,'limit',plan.answers,
      'used',case when plan.budget>0 then least(plan.answers,floor(plan.answers*spent/plan.budget))::integer else 0 end,
      'resetsAt',case when not plan.is_trial then asystent_private.ai_month_start(1) end,'startsAt',plan.starts_at,'endsAt',plan.ends_at);
  end if;

  -- Dostęp nadany ręcznie przez administratora albo firma administratora: AI działa tylko na kluczu firmy.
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

-- Wyłącznik administratora istniał od 0034, ale serwer go nie czytał. Teraz działa, więc zaczyna od „włączone”.
update public.ai_provider_controls set enabled=true,experimental=false,updated_at=now() where provider='openrouter' and not enabled;

/** Dla serwera: razem z kwotami, dziennym limitem wszystkich prób i wyłącznikiem administratora (paused). */
create function public.ai_allowance(target_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare result jsonb;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  result:=asystent_private.ai_allowance(target_organization_id)
    ||jsonb_build_object('paused',exists(select 1 from public.ai_provider_controls c where c.provider='openrouter' and not c.enabled));
  if result->>'source'='trial' then
    result:=result||jsonb_build_object('pool',asystent_private.trial_pool_usd(),'poolSpent',asystent_private.trial_pool_spent());
  end if;
  return result;
end
$function$;

/** Dla członka firmy: ile odpowiedzi zostało i do kiedy. Bez kwot w dolarach. */
create function public.get_ai_allowance(target_organization_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare a jsonb; last_plan record; share numeric;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then raise exception 'Active organization membership required' using errcode='42501'; end if;
  a:=asystent_private.ai_allowance(target_organization_id);
  if a->>'source'='none' then
    -- Co asystent zdążył zrobić, zanim skończyła się próba albo plan.
    select p.is_trial,x.starts_at,x.ends_at,x.collect_stopped_at into last_plan
      from public.system_admin_package_assignments x join public.system_admin_packages p on p.package_id=x.package_id
      where x.organization_id=target_organization_id and x.ends_at<=now() order by x.ends_at desc limit 1;
    if last_plan.ends_at is null then return a; end if;
    return a||jsonb_build_object('ended',case when last_plan.is_trial then 'trial' else 'plan' end,'endedAt',last_plan.ends_at,
      'collectUntil',case when asystent_private.inbox_collecting(target_organization_id) then last_plan.ends_at+interval '30 days' end,
      'written',(select count(*) from public.ai_usage u where u.organization_id=target_organization_id and u.operation='reply_suggestion' and u.status='succeeded'
        and u.created_at>=last_plan.starts_at and u.created_at<=last_plan.ends_at));
  end if;
  if a->>'source'='manual' then return a; end if;
  share:=case when (a->>'budget')::numeric>0 then (a->>'spent')::numeric/(a->>'budget')::numeric else 1 end;
  -- Firma z własnym płatnym kluczem nie ma naszego limitu.
  return (a-'budget'-'spent')||jsonb_build_object('percent',least(100,floor(share*100))::integer,'out',share>=1,
    'own',exists(select 1 from public.organization_ai_providers p where p.organization_id=target_organization_id and p.provider in ('openai','gemini','anthropic')
      and p.encrypted_api_key is not null and p.cost_consent_at is not null and p.model is not null and p.model<>'provider-managed'));
end
$function$;

/** Czy po końcu próby albo planu nadal odbieramy wiadomości: 30 dni, bez AI. Nie, gdy administrator odebrał dostęp albo właściciel to zatrzymał. */
create function asystent_private.inbox_collecting(target_organization_id uuid) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $function$
  select asystent_private.organization_access_is_enabled(target_organization_id)
    and not exists(select 1 from public.system_admin_package_assignments a where a.organization_id=target_organization_id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now()))
    and not exists(select 1 from public.user_feature_overrides o where o.organization_id=target_organization_id and o.feature_key='gmail' and not o.enabled and o.starts_at<=now() and (o.ends_at is null or o.ends_at>now()))
    and coalesce((select a.collect_stopped_at is null and a.ends_at>now()-interval '30 days' and 'gmail'=any(p.feature_keys)
      from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
      where a.organization_id=target_organization_id and a.ends_at<=now() order by a.ends_at desc limit 1),false);
$function$;
/** Czy serwer ma zapisywać wiadomości firmy, z każdego kanału: ma Skrzynkę w planie, prowadzi ją administrator systemu albo trwa 30 dni po końcu próby lub planu. */
create function public.collects_inbox(target_organization_id uuid) returns boolean
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  return exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.role in ('owner','admin')
      and (public.system_admin_resolve_feature_access(target_organization_id,m.user_id,'gmail') or exists(select 1 from public.system_admins s where s.user_id=m.user_id)))
    or asystent_private.inbox_collecting(target_organization_id);
end
$function$;
/** Właściciel nie chce, żebyśmy po próbie dalej odbierali jego pocztę. */
create function public.stop_inbox_collecting(target_organization_id uuid) returns void
language plpgsql security definer set search_path=pg_catalog,public as $function$
begin
  if auth.uid() is null or not asystent_private.is_org_manager(target_organization_id) then raise exception 'Owner or administrator required' using errcode='42501'; end if;
  update public.system_admin_package_assignments set collect_stopped_at=now() where organization_id=target_organization_id and ends_at<=now() and collect_stopped_at is null;
end
$function$;

/** Firmy, dla których AI w ogóle ma po co ruszać kolejkę: z planem, próbą albo ręcznym dostępem. */
create function public.ai_ready_organizations(organizations uuid[]) returns uuid[]
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  return (select coalesce(array_agg(o.id),'{}') from unnest(organizations[1:500]) o(id)
    where exists(select 1 from public.system_admin_package_assignments a where a.organization_id=o.id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now()))
      or asystent_private.ai_allowance(o.id)->>'source'<>'none');
end
$function$;

/** Pilnuje budżetu przy każdej rezerwacji. Nazwy błędów czyta serwer, więc nie zmieniaj ich bez zmiany w src/lib/ai/budget.mjs. */
create function asystent_private.require_ai_budget(target_organization_id uuid, wanted_source text) returns void
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare a jsonb := asystent_private.ai_allowance(target_organization_id); waiting numeric;
begin
  if wanted_source='own' then
    if a->>'source'='none' then raise exception 'ai_plan_required' using errcode='P0001'; end if;
    return;
  end if;
  if a->>'source'<>wanted_source then raise exception 'ai_plan_required' using errcode='P0001'; end if;
  select coalesce(sum(r.reserved_cost_usd),0) into waiting from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.ai_source=wanted_source and r.status='pending' and r.expires_at>now();
  if (a->>'budget')::numeric<=0 then raise exception 'ai_not_in_plan' using errcode='P0001'; end if;
  if (a->>'spent')::numeric+waiting>=(a->>'budget')::numeric then
    if wanted_source='trial' then raise exception 'ai_trial_limit' using errcode='P0001'; end if;
    raise exception 'ai_budget_reached' using errcode='P0001';
  end if;
  if wanted_source='trial' and asystent_private.trial_pool_spent()>=asystent_private.trial_pool_usd() then raise exception 'ai_trial_pool' using errcode='P0001'; end if;
end
$function$;
/** target_model: „źródło:dostawca:model”. Dawne „byok” to własny klucz firmy. */
create function asystent_private.ai_source_of(target_model text) returns text
language sql immutable set search_path=pg_catalog as $function$
  select case split_part(coalesce(target_model,''),':',1) when 'platform' then 'platform' when 'trial' then 'trial' else 'own' end;
$function$;

create or replace function public.reserve_ai_usage(actor_user_id uuid, target_organization_id uuid, reserved_tokens integer, target_model text) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $function$
declare actor_role text; active_user_requests bigint; active_org_requests bigint; reservation_id uuid; wanted_source text := asystent_private.ai_source_of(target_model);
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode='42501';
  end if;
  select m.role into actor_role from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=actor_user_id;
  if actor_role not in ('owner','admin') then raise exception 'Owner or administrator required' using errcode='42501'; end if;
  if not public.byok_ai_feature_access(target_organization_id,actor_user_id) then
    raise exception 'AI generation feature is disabled' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,0));
  select count(*) into active_user_requests from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.user_id=actor_user_id and r.status='pending' and r.expires_at>now();
  select count(*) into active_org_requests from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.status='pending' and r.expires_at>now();
  if active_user_requests>=1 or active_org_requests>=25 then
    raise exception 'AI concurrency protection limit reached; retry after active requests finish' using errcode='54000';
  end if;
  perform asystent_private.require_ai_budget(target_organization_id,wanted_source);
  -- Klucza firmy nie ograniczamy: płaci za niego sama. Dla klucza serwera rezerwujemy typowy koszt jednej odpowiedzi.
  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens,reserved_cost_usd,ai_source,provider,model)
    values(target_organization_id,actor_user_id,0,case when wanted_source='own' then 0 else 0.003 end,wanted_source,nullif(split_part(coalesce(target_model,''),':',2),''),
      nullif(left(substring(coalesce(target_model,'') from '^[^:]*:[^:]*:(.*)$'),180),'')) returning id into reservation_id;
  return reservation_id;
end
$function$;

create or replace function public.reserve_scheduled_ai_usage(actor_user_id uuid, target_organization_id uuid, reserved_tokens integer, target_model text) returns uuid
language plpgsql security definer set search_path=pg_catalog,public as $function$
declare active_org_requests bigint; reservation_id uuid; wanted_source text := asystent_private.ai_source_of(target_model);
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id
      and m.user_id=actor_user_id and m.role in ('owner','admin'))
    or public.byok_ai_feature_access(target_organization_id,actor_user_id) is not true then
    raise exception 'Active AI-enabled organization administrator required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,0));
  select count(*) into active_org_requests from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.status='pending' and r.expires_at>now();
  if active_org_requests>=25 then raise exception 'AI concurrency protection limit reached' using errcode='54000'; end if;
  perform asystent_private.require_ai_budget(target_organization_id,wanted_source);
  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens,reserved_cost_usd,ai_source,provider,model)
    values(target_organization_id,actor_user_id,0,case when wanted_source='own' then 0 else 0.003 end,wanted_source,nullif(split_part(coalesce(target_model,''),':',2),''),
      nullif(left(substring(coalesce(target_model,'') from '^[^:]*:[^:]*:(.*)$'),180),'')) returning id into reservation_id;
  return reservation_id;
end
$function$;

create or replace function public.store_scheduled_ai_suggestions(target_job_id uuid, target_lease_token uuid, target_reservation_id uuid, suggestions jsonb, input_token_count integer, output_token_count integer, provider_cost numeric) returns integer
language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $function$
declare
  job_row public.social_suggestion_jobs%rowtype; reservation public.ai_usage_reservations%rowtype;
  suggestion jsonb; suggestion_body text; suggestion_platform text; suggestion_number smallint; created_count integer:=0;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  select * into job_row from public.social_suggestion_jobs where id=target_job_id for update;
  if not found then raise exception 'Suggestion job not found' using errcode='P0002'; end if;
  if job_row.status='succeeded' then
    return (select count(*)::integer from public.social_posts where suggestion_job_id=target_job_id);
  end if;
  if job_row.status<>'leased' or job_row.lease_token is distinct from target_lease_token then
    raise exception 'Suggestion job lease is no longer valid' using errcode='55000';
  end if;
  if job_row.actor_user_id is null or not exists(select 1 from public.organization_members m where m.organization_id=job_row.organization_id
      and m.user_id=job_row.actor_user_id and m.role in ('owner','admin'))
    or public.byok_ai_feature_access(job_row.organization_id,job_row.actor_user_id) is not true then
    raise exception 'An AI-enabled organization administrator is required' using errcode='42501';
  end if;
  if jsonb_typeof(suggestions)<>'array' or jsonb_array_length(suggestions) not between 1 and cardinality(job_row.platforms)*job_row.suggestions_per_platform
    or input_token_count is not null and input_token_count<0 or output_token_count is not null and output_token_count<0
    or provider_cost is not null and provider_cost<0 then raise exception 'Invalid scheduled proposals' using errcode='22023'; end if;
  select * into reservation from public.ai_usage_reservations r where r.id=target_reservation_id
    and r.organization_id=job_row.organization_id and r.user_id=job_row.actor_user_id and r.status='pending' and r.expires_at>now();
  if not found then raise exception 'AI reservation is unavailable' using errcode='55000'; end if;

  for suggestion in select value from jsonb_array_elements(suggestions)
  loop
    suggestion_body:=btrim(coalesce(suggestion->>'body',''));
    suggestion_platform:=suggestion->>'platform';
    suggestion_number:=(suggestion->>'index')::smallint;
    if char_length(suggestion_body) not between 1 and 10000 or suggestion_platform<>all(job_row.platforms)
      or suggestion_number not between 1 and job_row.suggestions_per_platform then
      raise exception 'Invalid scheduled proposal item' using errcode='22023';
    end if;
    if suggestion->>'style' not in ('educational','fact','offer','customer_story','service_showcase','engagement_question','announcement','promotion','guide','behind_scenes','seasonal') then
      raise exception 'Invalid scheduled proposal style' using errcode='22023';
    end if;
    insert into public.social_posts(organization_id,body,platform,status,source,created_by,suggestion_job_id,suggestion_index,suggestion_style)
      values(job_row.organization_id,suggestion_body,suggestion_platform,'pending_approval','scheduled_ai',job_row.actor_user_id,target_job_id,suggestion_number,suggestion->>'style')
      on conflict do nothing;
    if found then
      created_count:=created_count+1;
      insert into public.social_post_versions(organization_id,post_id,body,platform,source,created_by)
        select p.organization_id,p.id,p.body,p.platform,'ai_generation',job_row.actor_user_id
        from public.social_posts p where p.organization_id=job_row.organization_id and p.suggestion_job_id=target_job_id
          and p.platform=suggestion_platform and p.suggestion_index=suggestion_number;
    end if;
  end loop;
  if created_count=0 and not exists(select 1 from public.social_posts where suggestion_job_id=target_job_id) then
    raise exception 'No scheduled proposals were stored' using errcode='55000';
  end if;
  update public.ai_usage_reservations set status='finished',finished_at=now()
    where id=target_reservation_id and status='pending';
  insert into public.ai_usage(organization_id,user_id,operation,feature,model,input_tokens,output_tokens,
    input_tokens_available,output_tokens_available,provider_cost_usd,estimated_cost_usd,status,provider,ai_source)
  values(job_row.organization_id,job_row.actor_user_id,'generation','scheduled_social_suggestion',coalesce(reservation.model,'unknown'),
    coalesce(input_token_count,0),coalesce(output_token_count,0),input_token_count is not null,output_token_count is not null,
    case when reservation.provider='openrouter' then provider_cost end,null,'succeeded',reservation.provider,reservation.ai_source);
  if reservation.provider is not null then
    if reservation.ai_source='own' then
      update public.organization_ai_providers p set last_used_at=now(),connection_status='connected',last_error_code=null
        where p.organization_id=job_row.organization_id and p.provider=reservation.provider;
    end if;
    insert into public.ai_provider_audit(organization_id,actor_user_id,provider,action,model)
      values(job_row.organization_id,job_row.actor_user_id,reservation.provider,'request_succeeded',reservation.model);
  end if;
  update public.social_suggestion_jobs set status='succeeded',lease_token=null,lease_expires_at=null,completed_at=now(),error_code=null
    where id=target_job_id;
  update public.organization_social_settings set suggestions_last_run_at=now(),suggestions_last_error_code=null
    where organization_id=job_row.organization_id;
  return created_count;
end
$function$;

/** Nowy plan albo większy budżet: kolejka nie czeka do pierwszego, tylko rusza od razu. Krótkich blokad (wiadomość właśnie w obróbce) nie ruszamy. */
create function asystent_private.wake_inbox_queue(target_organization_id uuid) returns void
language sql security definer set search_path=pg_catalog,public as $function$
  update public.inbox_cases set ai_retry_at=null where organization_id=target_organization_id and reply_status='none' and ai_retry_at>now()+interval '10 minutes';
$function$;
create function asystent_private.wake_inbox_after_assignment() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $function$
begin
  perform asystent_private.wake_inbox_queue(new.organization_id);
  return new;
end
$function$;
create trigger wake_inbox_after_assignment after insert on public.system_admin_package_assignments for each row execute function asystent_private.wake_inbox_after_assignment();

create or replace function public.start_free_trial() returns timestamptz
language plpgsql security definer set search_path=pg_catalog,public as $function$
declare caller uuid := auth.uid(); org_id uuid; pkg public.system_admin_packages%rowtype;
  trial_start timestamptz := now(); trial_end timestamptz := now()+interval '14 days';
  new_assignment uuid; feature text; mailbox text; all_features text[];
begin
  if caller is null then raise exception 'not_owner' using errcode='P0001'; end if;
  org_id := asystent_private.free_trial_member_organization(caller);
  if org_id is null or not exists(select 1 from public.organization_members m where m.organization_id = org_id and m.user_id = caller and m.role = 'owner') then
    raise exception 'not_owner' using errcode='P0001';
  end if;
  perform 1 from public.organizations o where o.id = org_id for update;
  select asystent_private.free_trial_email_hash(u.email) into mailbox from auth.users u where u.id = caller;
  if exists(select 1 from public.free_trial_claims c where c.user_id = caller or c.organization_id = org_id)
    or exists(select 1 from public.free_trial_email_claims e where e.email_hash = mailbox) then
    raise exception 'trial_used' using errcode='P0001';
  end if;
  if asystent_private.organization_has_paid_plan(org_id, caller) then raise exception 'has_plan' using errcode='P0001'; end if;
  if asystent_private.free_trial_blocked(caller) then raise exception 'trial_unavailable' using errcode='P0001'; end if;

  select coalesce(array_agg(f.feature_key order by f.feature_key), '{}') into all_features
    from public.system_feature_flags f where f.feature_key <> 'maintenance_mode';

  select * into pkg from public.system_admin_packages p where p.is_trial and p.active limit 1;
  if not found then
    insert into public.system_admin_packages(package_key,name,feature_keys,created_by,is_trial,listed,price_label,offer_description,monthly_cost_limit_usd,ai_answers)
    values('trial','Okres próbny',all_features,caller,true,false,'0 zł','14 dni pełnego dostępu do wszystkich funkcji, bez zobowiązań.',1,300)
    on conflict (package_key) do nothing;
    select * into pkg from public.system_admin_packages p where p.is_trial and p.active limit 1;
    if not found then raise exception 'trial_unavailable' using errcode='P0001'; end if;
  end if;
  -- Pakiet próbny zawsze obejmuje wszystkie funkcje, także dodane po jego utworzeniu.
  if pkg.feature_keys is distinct from all_features then
    update public.system_admin_packages set feature_keys = all_features where package_id = pkg.package_id;
  end if;

  insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
    values(pkg.package_id,org_id,caller,trial_start,trial_end,caller) returning assignment_id into new_assignment;
  insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_by)
    values(org_id,caller,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,trial_start,trial_end,caller)
  on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,
    daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,
    usage_reset_at=null,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
  foreach feature in array all_features loop
    insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
      values(org_id,caller,feature,true,trial_start,trial_end,caller)
    on conflict(organization_id,user_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
    -- Zespół firmy na czas próby; istniejących ustawień administratora nie nadpisujemy.
    insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,note,updated_by)
      values(org_id,feature,true,trial_start,trial_end,'Okres próbny 14 dni',caller)
    on conflict(organization_id,feature_key) do nothing;
  end loop;
  insert into public.free_trial_claims(user_id,organization_id,assignment_id,started_at,ends_at)
    values(caller,org_id,new_assignment,trial_start,trial_end);
  insert into public.free_trial_email_claims(email_hash) values(mailbox) on conflict do nothing;
  insert into public.system_admin_audit(actor_user_id,organization_id,action,after_state)
    values(caller,org_id,'free_trial_started',jsonb_build_object('assignmentId',new_assignment,'packageId',pkg.package_id,'endsAt',trial_end,'features',all_features));
  return trial_end;
end
$function$;

create or replace function public.get_free_trial_status() returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare caller uuid := auth.uid(); org_id uuid; assignment_end timestamptz;
begin
  if caller is null then return jsonb_build_object('status','unavailable','endsAt',null); end if;
  org_id := asystent_private.free_trial_member_organization(caller);
  if org_id is not null and asystent_private.organization_has_paid_plan(org_id, caller) then
    return jsonb_build_object('status','has_plan','endsAt',null);
  end if;
  -- Także próba nadana albo przedłużona w panelu administratora.
  select a.ends_at into assignment_end from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
    where p.is_trial and a.user_id=caller and a.starts_at<=now() and a.ends_at>now() order by a.ends_at desc limit 1;
  if assignment_end is not null then return jsonb_build_object('status','active','endsAt',assignment_end); end if;
  if exists(select 1 from public.free_trial_claims c where c.user_id = caller) then return jsonb_build_object('status','used','endsAt',null); end if;
  if org_id is null or not exists(select 1 from public.organization_members m where m.organization_id = org_id and m.user_id = caller and m.role = 'owner') then
    return jsonb_build_object('status','unavailable','endsAt',null);
  end if;
  if exists(select 1 from public.free_trial_claims c where c.organization_id = org_id)
    or exists(select 1 from public.free_trial_email_claims e join auth.users u on u.id = caller where e.email_hash = asystent_private.free_trial_email_hash(u.email)) then
    return jsonb_build_object('status','used','endsAt',null);
  end if;
  if asystent_private.free_trial_blocked(caller) then return jsonb_build_object('status','unavailable','endsAt',null); end if;
  return jsonb_build_object('status','available','endsAt',null);
end
$function$;

/** Próby, które kończą się za trzy dni albo wcześniej. Każda raz, w dzień, przez pocztę podłączoną w tej firmie (jak raport tygodniowy). */
create function public.claim_trial_reminders(batch_size integer default 3) returns setof jsonb
language plpgsql security definer set search_path=pg_catalog,public as $function$
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'service_role_required' using errcode='42501'; end if;
  if extract(hour from now() at time zone 'Europe/Warsaw') not between 8 and 18 then return; end if;
  return query with picked as (
    select a.assignment_id from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
    where p.is_trial and a.reminded_at is null and a.starts_at<=now()-interval '1 day' and a.ends_at>now()+interval '1 hour' and a.ends_at<=now()+interval '3 days'
      and asystent_private.organization_access_is_enabled(a.organization_id) and asystent_private.company_mailbox(a.organization_id,null) is not null
      and not exists(select 1 from public.system_admin_package_assignments x join public.system_admin_packages q on q.package_id=x.package_id
        where x.organization_id=a.organization_id and not q.is_trial and (x.ends_at is null or x.ends_at>now()))
    order by a.ends_at limit greatest(1,least(coalesce(batch_size,3),20)) for update of a skip locked
  ), marked as (
    update public.system_admin_package_assignments a set reminded_at=now() from picked where a.assignment_id=picked.assignment_id returning a.assignment_id,a.organization_id,a.starts_at,a.ends_at
  )
  select jsonb_build_object('assignment_id',m.assignment_id,'organization_id',m.organization_id,'ends_at',m.ends_at,'business',b.business_name,'actor',o.user_id,
    'channel',asystent_private.company_mailbox(m.organization_id,s.mail_channel),
    'to',coalesce(nullif(s.notify_email,''),nullif(b.business_email,''),(select u.email from auth.users u where u.id=o.user_id)),
    'written',(select count(*) from public.ai_usage u where u.organization_id=m.organization_id and u.operation='reply_suggestion' and u.status='succeeded' and u.created_at>=m.starts_at))
  from marked m left join public.business_profiles b on b.organization_id=m.organization_id left join public.booking_settings s on s.organization_id=m.organization_id
    left join lateral (select om.user_id from public.organization_members om where om.organization_id=m.organization_id and om.role in ('owner','admin') order by (om.role='owner') desc, om.created_at limit 1) o on true;
end
$function$;

create or replace function public.get_package_offers() returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.package_id,'name',p.name,'price',p.price_label,'description',p.offer_description,'answers',coalesce(p.ai_answers,0),
    'features',(select coalesce(jsonb_agg(line.body order by coalesce(array_position(array['google_calendar','gmail','ai_generation','ai_style','ai_knowledge','automations','quotes','social_publish','statistics'],f.feature_key),99),f.feature_key,line.position),'[]'::jsonb)
                from public.system_feature_flags f
                cross join lateral (select btrim(part) as body, position
                  from regexp_split_to_table(coalesce(nullif(btrim(f.description),''),f.feature_key),';') with ordinality as parts(part,position)) line
                where f.feature_key=any(p.feature_keys) and line.body<>''
                  and f.feature_key not in ('maintenance_mode','integrations','settings','company_profile'))
  ) order by p.sort_order, p.created_at),'[]'::jsonb)
  from public.system_admin_packages p where p.active and p.listed;
$function$;

create or replace function public.get_system_admin_package_offers(actor_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  return coalesce((select jsonb_object_agg(package_id::text, jsonb_build_object('price',price_label,'description',offer_description,'listed',listed,'sortOrder',sort_order,
      'aiBudgetUsd',coalesce(monthly_cost_limit_usd,0),'aiAnswers',coalesce(ai_answers,0),'trial',is_trial))
    from public.system_admin_packages), '{}'::jsonb);
end
$function$;

/** Ile AI jest w planie: kwota dla nas, liczba odpowiedzi dla klienta. Zmiana obejmuje od razu wszystkie firmy z tym planem. */
create function public.set_system_admin_package_ai(actor_user_id uuid, target_package_id uuid, new_budget_usd numeric, new_answers integer) returns void
language plpgsql security definer set search_path=pg_catalog,public as $function$
declare before_state jsonb; assigned uuid;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  if new_budget_usd is null or new_budget_usd not between 0 and 100 or new_answers is null or new_answers not between 0 and 100000 then raise exception 'Invalid AI allowance' using errcode='22023'; end if;
  select jsonb_build_object('aiBudgetUsd',monthly_cost_limit_usd,'aiAnswers',ai_answers) into before_state from public.system_admin_packages where package_id=target_package_id for update;
  if before_state is null then raise exception 'Package not found' using errcode='P0002'; end if;
  update public.system_admin_packages set monthly_cost_limit_usd=new_budget_usd,ai_answers=new_answers where package_id=target_package_id;
  for assigned in select distinct a.organization_id from public.system_admin_package_assignments a where a.package_id=target_package_id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now()) loop
    perform asystent_private.wake_inbox_queue(assigned);
  end loop;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
    values(actor_user_id,'package_updated',before_state,jsonb_build_object('packageId',target_package_id,'aiBudgetUsd',new_budget_usd,'aiAnswers',new_answers));
end
$function$;

/** Panel administratora: ile w tym miesiącu kosztuje nas AI każdej firmy i ile z dziennego limitu wydały próby. */
create function public.get_system_admin_ai_costs(actor_user_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $function$
declare from_at timestamptz := asystent_private.ai_month_start();
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  return (with month_usage as (
      select u.organization_id,sum(coalesce(u.provider_cost_usd,case when u.status='succeeded' then 0.003 else 0 end)) filter (where u.ai_source in ('platform','trial')) as cost,count(*) filter (where u.status='succeeded') as done,
        count(*) filter (where u.status='failed') as failed,count(*) filter (where u.status='succeeded' and u.operation='reply_suggestion') as replies
      from public.ai_usage u where u.created_at>=from_at group by u.organization_id
    ), firms as (
      select o.id,o.name,asystent_private.ai_allowance(o.id) as allowance,coalesce(m.cost,0) as cost,coalesce(m.done,0) as done,coalesce(m.failed,0) as failed,coalesce(m.replies,0) as replies
      from public.organizations o left join month_usage m on m.organization_id=o.id
      where m.organization_id is not null or exists(select 1 from public.system_admin_package_assignments a where a.organization_id=o.id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now()))
    )
    select jsonb_build_object('from',from_at,'totalUsd',coalesce(sum(cost),0),
      'firms',coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'source',allowance->>'source','plan',allowance->>'plan','budgetUsd',(allowance->>'budget')::numeric,'spentUsd',(allowance->>'spent')::numeric,'costUsd',cost,
        'limit',(allowance->>'limit')::integer,'used',(allowance->>'used')::integer,'endsAt',allowance->>'endsAt','requests',done,'failed',failed,'replies',replies) order by cost desc,done desc,name),'[]'::jsonb),
      'trialsActive',count(*) filter (where allowance->>'source'='trial'),
      'trialPoolUsd',asystent_private.trial_pool_usd(),'trialSpentTodayUsd',asystent_private.trial_pool_spent())
    from firms);
end
$function$;

do $grants$
declare name text;
begin
  foreach name in array array['public.ai_allowance(uuid)','public.collects_inbox(uuid)','public.ai_ready_organizations(uuid[])','public.claim_trial_reminders(integer)',
    'public.set_system_admin_package_ai(uuid,uuid,numeric,integer)','public.get_system_admin_ai_costs(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated',name); execute format('grant execute on function %s to service_role',name);
  end loop;
  foreach name in array array['public.get_ai_allowance(uuid)','public.stop_inbox_collecting(uuid)'] loop
    execute format('revoke all on function %s from public, anon',name); execute format('grant execute on function %s to authenticated, service_role',name);
  end loop;
  foreach name in array array['asystent_private.ai_month_start(integer)','asystent_private.trial_pool_usd()','asystent_private.trial_pool_spent()','asystent_private.ai_allowance(uuid)','asystent_private.inbox_collecting(uuid)','asystent_private.require_ai_budget(uuid,text)',
    'asystent_private.ai_source_of(text)','asystent_private.wake_inbox_queue(uuid)','asystent_private.wake_inbox_after_assignment()'] loop
    execute format('revoke all on function %s from public, anon, authenticated',name);
  end loop;
end
$grants$;
