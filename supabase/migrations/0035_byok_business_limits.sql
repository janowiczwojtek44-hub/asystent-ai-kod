-- Business quotas for customer-owned providers must not require platform spend
-- controls. Monetary caps still require a configured platform budget and pricing.
do $preflight$
begin
  if to_regprocedure('public.set_system_admin_customer_ai_limits(uuid,uuid,uuid,integer,integer,bigint,bigint,numeric,timestamptz,timestamptz)') is null
    or to_regprocedure('public.create_system_admin_package(uuid,text,text,text[],integer,integer,bigint,bigint,numeric)') is null
    or to_regprocedure('public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz)') is null then
    raise exception '0035 requires customer AI limit and package RPCs from migration 0030';
  end if;
end
$preflight$;

create or replace function public.set_system_admin_customer_ai_limits(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,new_daily_requests integer,new_monthly_requests integer,new_daily_tokens bigint,new_monthly_tokens bigint,new_monthly_cost numeric,new_starts_at timestamptz,new_ends_at timestamptz)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb; declare new_state jsonb; declare budget numeric;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if (new_daily_requests is not null and new_daily_requests not between 0 and 100000) or (new_monthly_requests is not null and new_monthly_requests not between 0 and 100000)
    or (new_daily_tokens is not null and new_daily_tokens not between 0 and 100000000) or (new_monthly_tokens is not null and new_monthly_tokens not between 0 and 100000000)
    or (new_monthly_cost is not null and new_monthly_cost<0) or new_starts_at is null or (new_ends_at is not null and new_ends_at<=new_starts_at) then raise exception 'Invalid AI limits' using errcode='22023'; end if;
  if not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  if new_monthly_cost is not null then
    select monthly_budget_usd into budget from public.system_ai_platform_budget where singleton=true;
    if budget is null or new_monthly_cost>budget or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then
      raise exception 'Configure platform AI budget and model pricing before setting a cost limit' using errcode='22023';
    end if;
  end if;
  if target_user_id is null then
    select to_jsonb(l) into old_state from public.organization_ai_limits l where l.organization_id=target_organization_id;
    insert into public.organization_ai_limits(organization_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,package_starts_at,package_ends_at,updated_at,updated_by)
    values(target_organization_id,new_daily_requests,new_monthly_requests,new_daily_tokens,new_monthly_tokens,new_monthly_cost,new_starts_at,new_ends_at,now(),actor_user_id)
    on conflict(organization_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,package_starts_at=excluded.package_starts_at,package_ends_at=excluded.package_ends_at,updated_at=now(),updated_by=actor_user_id;
  else
    if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id) then raise exception 'User is not a member of organization' using errcode='22023'; end if;
    select to_jsonb(l) into old_state from public.user_ai_limits l where l.organization_id=target_organization_id and l.user_id=target_user_id;
    insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_at,updated_by)
    values(target_organization_id,target_user_id,new_daily_requests,new_monthly_requests,new_daily_tokens,new_monthly_tokens,new_monthly_cost,new_starts_at,new_ends_at,now(),actor_user_id)
    on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_at=now(),updated_by=actor_user_id;
  end if;
  new_state:=jsonb_build_object('organizationId',target_organization_id,'userId',target_user_id,'dailyRequests',new_daily_requests,'monthlyRequests',new_monthly_requests,'dailyTokens',new_daily_tokens,'monthlyTokens',new_monthly_tokens,'monthlyCostUsd',new_monthly_cost,'startsAt',new_starts_at,'endsAt',new_ends_at);
  insert into public.system_admin_audit(actor_user_id,organization_id,action,before_state,after_state) values(actor_user_id,target_organization_id,'user_ai_limits_updated',coalesce(old_state,'{}'::jsonb),new_state);
end
$function$;

create or replace function public.create_system_admin_package(actor_user_id uuid,package_key text,package_name text,feature_keys text[],daily_requests integer,monthly_requests integer,daily_tokens bigint,monthly_tokens bigint,monthly_cost numeric)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_package_id uuid; declare budget numeric;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if package_key !~ '^[a-z][a-z0-9_-]{1,63}$' or char_length(package_name) not between 1 and 120 or exists(select 1 from unnest(coalesce(feature_keys,'{}')) f where not exists(select 1 from public.system_feature_flags sf where sf.feature_key=f)) then raise exception 'Invalid package' using errcode='22023'; end if;
  if daily_requests is not null and daily_requests not between 0 and 100000 or monthly_requests is not null and monthly_requests not between 0 and 100000
    or daily_tokens is not null and daily_tokens not between 0 and 100000000 or monthly_tokens is not null and monthly_tokens not between 0 and 100000000
    or monthly_cost is not null and monthly_cost<0 then raise exception 'Invalid package limits' using errcode='22023'; end if;
  if monthly_cost is not null then
    select monthly_budget_usd into budget from public.system_ai_platform_budget where singleton=true;
    if budget is null or budget<monthly_cost or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then
      raise exception 'Set a sufficient platform AI budget and current model pricing before setting a cost allowance' using errcode='22023';
    end if;
  end if;
  insert into public.system_admin_packages(package_key,name,feature_keys,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,created_by)
  values(package_key,package_name,coalesce(feature_keys,'{}'),daily_requests,monthly_requests,daily_tokens,monthly_tokens,monthly_cost,actor_user_id) returning package_id into new_package_id;
  insert into public.system_admin_audit(actor_user_id,action,after_state) values(actor_user_id,'package_created',jsonb_build_object('packageId',new_package_id,'key',package_key,'name',package_name));
  return new_package_id;
end
$function$;

create or replace function public.record_system_admin_payment(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,target_package_id uuid,payment_amount numeric,payment_currency text,payment_reference text,payment_starts_at timestamptz,payment_ends_at timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_payment_id uuid; declare pkg public.system_admin_packages%rowtype; declare feature text; declare budget numeric;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if payment_amount is null or payment_amount<0 or payment_currency !~ '^[A-Z]{3}$' or payment_starts_at is null or (payment_ends_at is not null and payment_ends_at<=payment_starts_at) then raise exception 'Invalid payment' using errcode='22023'; end if;
  if not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  if target_user_id is not null and not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id) then raise exception 'User is not a member of organization' using errcode='22023'; end if;
  select * into pkg from public.system_admin_packages where package_id=target_package_id and active;
  if not found then raise exception 'Active package not found' using errcode='P0002'; end if;
  if pkg.monthly_cost_limit_usd is not null then
    select monthly_budget_usd into budget from public.system_ai_platform_budget where singleton=true;
    if budget is null or budget<pkg.monthly_cost_limit_usd or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then
      raise exception 'Platform budget or model pricing does not cover the package cost allowance' using errcode='22023';
    end if;
  end if;
  insert into public.system_admin_payments(organization_id,user_id,package_id,amount,currency,status,reference,paid_at,starts_at,ends_at,recorded_by)
    values(target_organization_id,target_user_id,target_package_id,payment_amount,payment_currency,'received',coalesce(payment_reference,''),now(),payment_starts_at,payment_ends_at,actor_user_id) returning payment_id into new_payment_id;
  insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,payment_id,assigned_by)
    values(target_package_id,target_organization_id,target_user_id,payment_starts_at,payment_ends_at,new_payment_id,actor_user_id);
  if target_user_id is null then
    insert into public.organization_ai_limits(organization_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,package_starts_at,package_ends_at,updated_by)
      values(target_organization_id,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,package_starts_at=excluded.package_starts_at,package_ends_at=excluded.package_ends_at,updated_by=actor_user_id,updated_at=now();
    foreach feature in array pkg.feature_keys loop
      insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by) values(target_organization_id,feature,true,payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
    end loop;
  else
    insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_by)
      values(target_organization_id,target_user_id,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
    foreach feature in array pkg.feature_keys loop
      insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by) values(target_organization_id,target_user_id,feature,true,payment_starts_at,payment_ends_at,actor_user_id)
      on conflict(organization_id,user_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
    end loop;
  end if;
  insert into public.system_admin_audit(actor_user_id,organization_id,action,after_state)
    values(actor_user_id,target_organization_id,'payment_received',jsonb_build_object('paymentId',new_payment_id,'userId',target_user_id,'packageId',target_package_id,'amount',payment_amount,'currency',payment_currency,'startsAt',payment_starts_at,'endsAt',payment_ends_at));
  return new_payment_id;
end
$function$;

revoke all on function public.set_system_admin_customer_ai_limits(uuid,uuid,uuid,integer,integer,bigint,bigint,numeric,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.set_system_admin_customer_ai_limits(uuid,uuid,uuid,integer,integer,bigint,bigint,numeric,timestamptz,timestamptz) to service_role;
revoke all on function public.create_system_admin_package(uuid,text,text,text[],integer,integer,bigint,bigint,numeric) from public,anon,authenticated;
grant execute on function public.create_system_admin_package(uuid,text,text,text[],integer,integer,bigint,bigint,numeric) to service_role;
revoke all on function public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz) to service_role;
notify pgrst,'reload schema';
