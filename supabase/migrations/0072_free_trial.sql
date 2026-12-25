-- Self-service 3-day free trial.
-- An owner/admin starts it once; it is limited to one per user AND one per
-- organisation, and is not offered while the organisation has a paid plan.
-- It reuses the package model: an assignment of the package marked is_trial,
-- per-user feature overrides and AI limits that all end after three days.

do $preflight$
begin
  if to_regclass('public.system_admin_packages') is null or to_regclass('public.system_admin_package_assignments') is null
    or to_regclass('public.user_feature_overrides') is null or to_regclass('public.user_ai_limits') is null then
    raise exception '0072 requires package management migrations';
  end if;
end
$preflight$;

alter table public.system_admin_packages add column if not exists is_trial boolean not null default false;
create unique index if not exists system_admin_packages_single_trial_idx on public.system_admin_packages((true)) where is_trial and active;

alter table public.system_admin_audit drop constraint system_admin_audit_action_check;
alter table public.system_admin_audit add constraint system_admin_audit_action_check check (action in (
  'organization_access_updated','organization_ai_limits_updated','user_feature_updated','organization_feature_updated',
  'system_feature_updated','user_ai_limits_updated','package_created','package_updated','package_deleted','package_assigned','payment_received',
  'customer_note_updated','user_banned','user_unbanned','password_reset_requested','user_deletion_requested','user_deleted',
  'platform_ai_budget_updated','model_pricing_updated','ai_usage_reset','free_trial_started'
));

create table public.free_trial_claims (
  user_id uuid primary key references auth.users(id) on delete cascade,
  organization_id uuid not null unique references public.organizations(id) on delete cascade,
  assignment_id uuid not null references public.system_admin_package_assignments(assignment_id) on delete cascade,
  started_at timestamptz not null default now(),
  ends_at timestamptz not null,
  check (ends_at > started_at)
);
alter table public.free_trial_claims enable row level security;
alter table public.free_trial_claims force row level security;
revoke all on public.free_trial_claims from public,anon,authenticated;
grant select on public.free_trial_claims to authenticated;
grant all on public.free_trial_claims to service_role;
create policy free_trial_claims_member_read on public.free_trial_claims for select to authenticated
  using (asystent_private.is_org_member(organization_id));

-- Caller's single organisation where they are owner/admin, or null.
create function asystent_private.free_trial_organization(target_user_id uuid)
returns uuid language sql stable security definer set search_path=pg_catalog,public
as $function$
  select case when count(*) = 1 then (array_agg(m.organization_id))[1] end
  from public.organization_members m
  where m.user_id = target_user_id and m.role in ('owner','admin');
$function$;
revoke all on function asystent_private.free_trial_organization(uuid) from public,anon,authenticated;

create function asystent_private.organization_has_paid_plan(target_organization_id uuid, target_user_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public
as $function$
  select exists(
    select 1 from public.system_admin_package_assignments a
    join public.system_admin_packages p on p.package_id = a.package_id
    where a.organization_id = target_organization_id
      and (a.user_id is null or a.user_id = target_user_id)
      and not p.is_trial
      and a.starts_at <= now() and (a.ends_at is null or a.ends_at > now())
  );
$function$;
revoke all on function asystent_private.organization_has_paid_plan(uuid,uuid) from public,anon,authenticated;

create function public.get_free_trial_status()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare caller uuid := auth.uid(); declare org_id uuid; declare claim public.free_trial_claims%rowtype;
begin
  if caller is null then return jsonb_build_object('status','unavailable','endsAt',null); end if;
  select * into claim from public.free_trial_claims c where c.user_id = caller
    or c.organization_id in (select m.organization_id from public.organization_members m where m.user_id = caller)
    order by c.ends_at desc limit 1;
  if found then
    return jsonb_build_object('status', case when claim.ends_at > now() then 'active' else 'used' end, 'endsAt', claim.ends_at);
  end if;
  org_id := asystent_private.free_trial_organization(caller);
  if org_id is null then return jsonb_build_object('status','unavailable','endsAt',null); end if;
  if asystent_private.organization_has_paid_plan(org_id, caller) then return jsonb_build_object('status','has_plan','endsAt',null); end if;
  return jsonb_build_object('status','available','endsAt',null);
end
$function$;
revoke all on function public.get_free_trial_status() from public,anon;
grant execute on function public.get_free_trial_status() to authenticated;

create function public.start_free_trial()
returns timestamptz language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare caller uuid := auth.uid(); declare org_id uuid; declare pkg public.system_admin_packages%rowtype;
declare trial_start timestamptz := now(); declare trial_end timestamptz := now() + interval '3 days';
declare new_assignment uuid; declare feature text;
begin
  if caller is null then raise exception 'not_owner' using errcode='P0001'; end if;
  org_id := asystent_private.free_trial_organization(caller);
  if org_id is null then raise exception 'not_owner' using errcode='P0001'; end if;
  perform 1 from public.organizations o where o.id = org_id for update;
  if exists(select 1 from public.free_trial_claims c where c.user_id = caller or c.organization_id = org_id) then
    raise exception 'trial_used' using errcode='P0001';
  end if;
  if asystent_private.organization_has_paid_plan(org_id, caller) then raise exception 'has_plan' using errcode='P0001'; end if;

  select * into pkg from public.system_admin_packages p where p.is_trial and p.active limit 1;
  if not found then
    insert into public.system_admin_packages(package_key,name,feature_keys,created_by,is_trial,listed,price_label,offer_description)
    values('trial-3d','Okres próbny',
      (select coalesce(array_agg(f.feature_key order by f.feature_key),'{}') from public.system_feature_flags f where f.feature_key <> 'maintenance_mode'),
      caller,true,false,'0 zł','3 dni pełnego dostępu bez zobowiązań.')
    returning * into pkg;
  end if;

  insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
    values(pkg.package_id,org_id,caller,trial_start,trial_end,caller) returning assignment_id into new_assignment;
  insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_by)
    values(org_id,caller,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,trial_start,trial_end,caller)
  on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,
    daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,
    starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
  for feature in select f.feature_key from public.system_feature_flags f loop
    insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
      values(org_id,caller,feature,feature = any(pkg.feature_keys),trial_start,trial_end,caller)
    on conflict(organization_id,user_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
  end loop;
  insert into public.free_trial_claims(user_id,organization_id,assignment_id,started_at,ends_at)
    values(caller,org_id,new_assignment,trial_start,trial_end);
  insert into public.system_admin_audit(actor_user_id,organization_id,action,after_state)
    values(caller,org_id,'free_trial_started',jsonb_build_object('assignmentId',new_assignment,'packageId',pkg.package_id,'endsAt',trial_end));
  return trial_end;
end
$function$;
revoke all on function public.start_free_trial() from public,anon;
grant execute on function public.start_free_trial() to authenticated;

notify pgrst,'reload schema';
