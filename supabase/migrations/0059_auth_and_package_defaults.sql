-- Restore the signup invariant if the auth trigger was missing from a hosted project.
-- This is safe to rerun and does not touch existing users or organizations.
create or replace function public.create_initial_organization()
returns trigger language plpgsql security definer set search_path = public
as $$
declare new_org uuid;
begin
  insert into public.organizations(name) values ('Moja firma') returning id into new_org;
  insert into public.organization_members(organization_id, user_id, role)
    values (new_org, new.id, 'owner');
  insert into public.business_profiles(organization_id) values (new_org);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_organization on auth.users;
create trigger on_auth_user_created_organization
  after insert on auth.users
  for each row execute procedure public.create_initial_organization();

-- Missing explicit package/feature entitlement must never grant a paid feature.
create or replace function public.system_admin_feature_access(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,feature text)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare system_enabled boolean; declare has_user_override boolean; declare user_enabled boolean; declare has_org_entitlement boolean; declare org_enabled boolean;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or actor_user_id is distinct from target_user_id
    or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode='42501';
  end if;
  select enabled into system_enabled from public.system_feature_flags where feature_key=feature;
  if not coalesce(system_enabled,false) then return false; end if;
  select true,e.enabled into has_user_override,user_enabled from public.user_feature_overrides e
    where e.organization_id=target_organization_id and e.user_id=target_user_id and e.feature_key=feature
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if coalesce(has_user_override,false) then return user_enabled; end if;
  select true,e.enabled into has_org_entitlement,org_enabled from public.organization_feature_entitlements e
    where e.organization_id=target_organization_id and e.feature_key=feature
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(has_org_entitlement,false) and coalesce(org_enabled,false);
end
$function$;
revoke all on function public.system_admin_feature_access(uuid,uuid,uuid,text) from public,anon,service_role;
grant execute on function public.system_admin_feature_access(uuid,uuid,uuid,text) to authenticated;

create or replace function public.system_admin_resolve_feature_access(target_organization_id uuid,target_user_id uuid,feature text)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
declare system_enabled boolean; declare has_user_override boolean; declare user_enabled boolean; declare has_org_entitlement boolean; declare org_enabled boolean;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id)
    or exists(select 1 from auth.users u where u.id=target_user_id and u.banned_until>now())
    or not asystent_private.organization_access_is_enabled(target_organization_id) then return false; end if;
  select enabled into system_enabled from public.system_feature_flags where feature_key=feature;
  if not coalesce(system_enabled,false) then return false; end if;
  select true,e.enabled into has_user_override,user_enabled from public.user_feature_overrides e where e.organization_id=target_organization_id and e.user_id=target_user_id and e.feature_key=feature and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if coalesce(has_user_override,false) then return user_enabled; end if;
  select true,e.enabled into has_org_entitlement,org_enabled from public.organization_feature_entitlements e where e.organization_id=target_organization_id and e.feature_key=feature and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(has_org_entitlement,false) and coalesce(org_enabled,false);
end
$function$;
revoke all on function public.system_admin_resolve_feature_access(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.system_admin_resolve_feature_access(uuid,uuid,text) to service_role;

-- A replacement package resets every entitlement in its scope before enabling
-- the package's selected features, so old plans cannot leave stale access behind.
create or replace function public.record_system_admin_payment(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,target_package_id uuid,payment_amount numeric,payment_currency text,payment_reference text,payment_starts_at timestamptz,payment_ends_at timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_payment_id uuid; declare pkg public.system_admin_packages%rowtype; declare feature text;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if payment_amount is null or payment_amount<0 or payment_currency !~ '^[A-Z]{3}$' or payment_starts_at is null or (payment_ends_at is not null and payment_ends_at<=payment_starts_at) then raise exception 'Invalid payment' using errcode='22023'; end if;
  if target_user_id is not null and not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id) then raise exception 'User is not a member of organization' using errcode='22023'; end if;
  select * into pkg from public.system_admin_packages where package_id=target_package_id and active;
  if not found then raise exception 'Active package not found' using errcode='P0002'; end if;
  if pkg.daily_request_limit is not null or pkg.monthly_request_limit is not null or pkg.daily_token_limit is not null or pkg.monthly_token_limit is not null or pkg.monthly_cost_limit_usd is not null then
    if not exists(select 1 from public.system_ai_platform_budget b where b.singleton=true and b.monthly_budget_usd is not null and (pkg.monthly_cost_limit_usd is null or b.monthly_budget_usd>=pkg.monthly_cost_limit_usd))
      or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then raise exception 'Platform budget or model pricing does not cover this package' using errcode='22023'; end if;
  end if;
  insert into public.system_admin_payments(organization_id,user_id,package_id,amount,currency,status,reference,paid_at,starts_at,ends_at,recorded_by)
    values(target_organization_id,target_user_id,target_package_id,payment_amount,payment_currency,'received',coalesce(payment_reference,''),now(),payment_starts_at,payment_ends_at,actor_user_id) returning payment_id into new_payment_id;
  insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,payment_id,assigned_by)
    values(target_package_id,target_organization_id,target_user_id,payment_starts_at,payment_ends_at,new_payment_id,actor_user_id);
  if target_user_id is null then
    insert into public.organization_ai_limits(organization_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,package_starts_at,package_ends_at,updated_by)
      values(target_organization_id,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,package_starts_at=excluded.package_starts_at,package_ends_at=excluded.package_ends_at,updated_by=actor_user_id,updated_at=now();
    for feature in select feature_key from public.system_feature_flags loop
      insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
        values(target_organization_id,feature,feature=any(pkg.feature_keys),payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
    end loop;
  else
    insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_by)
      values(target_organization_id,target_user_id,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
    for feature in select feature_key from public.system_feature_flags loop
      insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
        values(target_organization_id,target_user_id,feature,feature=any(pkg.feature_keys),payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id,user_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
    end loop;
  end if;
  insert into public.system_admin_audit(actor_user_id,organization_id,action,after_state)
    values(actor_user_id,target_organization_id,'payment_received',jsonb_build_object('paymentId',new_payment_id,'userId',target_user_id,'packageId',target_package_id,'amount',payment_amount,'currency',payment_currency,'startsAt',payment_starts_at,'endsAt',payment_ends_at));
  return new_payment_id;
end
$function$;
revoke all on function public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz) to service_role;
