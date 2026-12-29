-- 3 dni za darmo = wszystkie funkcje asystenta.
-- Wcześniej okres próbny dawał funkcje zapisane w pakiecie przy jego pierwszym utworzeniu
-- (nowe funkcje, np. Leady, mogły wypaść) i tylko właścicielowi. Teraz:
--  * właściciel dostaje każdą włączoną funkcję systemu (bez trybu serwisowego),
--  * cała firma dostaje te funkcje na czas próby (bez nadpisywania ustawień nadanych przez administratora),
--  * pakiet próbny ma zawsze aktualną listę funkcji.
-- Reszta logiki (jedna próba na konto, firmę i adres e-mail, limity AI) bez zmian.

create or replace function public.start_free_trial()
 returns timestamp with time zone
 language plpgsql
 security definer
 set search_path to 'pg_catalog', 'public'
as $function$
declare caller uuid := auth.uid(); declare org_id uuid; declare pkg public.system_admin_packages%rowtype;
declare trial_start timestamptz := now(); declare trial_end timestamptz := now() + interval '3 days';
declare new_assignment uuid; declare feature text; declare mailbox text; declare all_features text[];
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
    insert into public.system_admin_packages(package_key,name,feature_keys,created_by,is_trial,listed,price_label,offer_description,
      daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit)
    values('trial-3d','Okres próbny',all_features,caller,true,false,'0 zł','3 dni pełnego dostępu do wszystkich funkcji, bez zobowiązań.',40,120,200000,600000)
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
    values(org_id,caller,coalesce(pkg.daily_request_limit,40),coalesce(pkg.monthly_request_limit,120),coalesce(pkg.daily_token_limit,200000),
      coalesce(pkg.monthly_token_limit,600000),pkg.monthly_cost_limit_usd,trial_start,trial_end,caller)
  on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,
    daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,
    usage_reset_at=null,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
  foreach feature in array all_features loop
    insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
      values(org_id,caller,feature,true,trial_start,trial_end,caller)
    on conflict(organization_id,user_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
    -- Zespół firmy na czas próby; istniejących ustawień administratora nie nadpisujemy.
    insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,note,updated_by)
      values(org_id,feature,true,trial_start,trial_end,'Okres próbny 3 dni',caller)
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
