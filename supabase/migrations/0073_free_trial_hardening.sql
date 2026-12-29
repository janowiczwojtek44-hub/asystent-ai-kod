-- Free trial hardening (review of 0072).
-- * Only the organisation OWNER can start it; only the claimant sees it as theirs.
-- * Strictly additive: it is refused when the user has any administrator-set
--   override or AI limit still in force (e.g. a package revocation), and it only
--   writes "enabled" overrides, so it can never shadow a paid organisation plan.
-- * Trial AI usage is capped; status follows the real assignment and paid plans.
-- * One trial per normalised mailbox (hash kept after account deletion).
-- * A switched-off trial package stops new trials with 'trial_unavailable'.

do $preflight$
begin
  if to_regclass('public.free_trial_claims') is null then raise exception '0073 requires 0072_free_trial'; end if;
end
$preflight$;

-- Conservative default caps for the trial package (editable in the package editor).
update public.system_admin_packages set
  daily_request_limit=coalesce(daily_request_limit,40), monthly_request_limit=coalesce(monthly_request_limit,120),
  daily_token_limit=coalesce(daily_token_limit,200000), monthly_token_limit=coalesce(monthly_token_limit,600000)
where is_trial;

create table public.free_trial_email_claims (
  email_hash text primary key check (email_hash ~ '^[0-9a-f]{64}$'),
  claimed_at timestamptz not null default now()
);
alter table public.free_trial_email_claims enable row level security;
alter table public.free_trial_email_claims force row level security;
revoke all on public.free_trial_email_claims from public,anon,authenticated;
grant all on public.free_trial_email_claims to service_role;

-- Gmail ignores dots and +tags; every provider ignores +tags and case.
create function asystent_private.free_trial_email_hash(email text)
returns text language sql immutable set search_path=pg_catalog
as $function$
  with parts as (
    select split_part(lower(btrim(email)),'@',1) as local_part, split_part(lower(btrim(email)),'@',2) as domain
  ), cleaned as (
    select case when domain in ('gmail.com','googlemail.com') then replace(split_part(local_part,'+',1),'.','') else split_part(local_part,'+',1) end as local_part,
      case when domain = 'googlemail.com' then 'gmail.com' else domain end as domain
    from parts
  )
  select encode(sha256(convert_to(local_part||'@'||domain,'UTF8')),'hex') from cleaned;
$function$;
revoke all on function asystent_private.free_trial_email_hash(text) from public,anon,authenticated;

-- The caller's single organisation, or null when they belong to several or none.
create function asystent_private.free_trial_member_organization(target_user_id uuid)
returns uuid language sql stable security definer set search_path=pg_catalog,public
as $function$
  select case when count(*) = 1 then (array_agg(m.organization_id))[1] end
  from public.organization_members m where m.user_id = target_user_id;
$function$;
revoke all on function asystent_private.free_trial_member_organization(uuid) from public,anon,authenticated;

-- Anything an administrator configured for this user that a trial must not overwrite.
create function asystent_private.free_trial_blocked(target_user_id uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public
as $function$
  select exists(select 1 from public.user_feature_overrides o where o.user_id = target_user_id and (o.ends_at is null or o.ends_at > now()))
    or exists(select 1 from public.user_ai_limits l where l.user_id = target_user_id and (l.ends_at is null or l.ends_at > now()))
    or exists(select 1 from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id = a.package_id
              where a.user_id = target_user_id and not p.is_trial)
    or exists(select 1 from public.system_admin_packages p where p.is_trial)
       and not exists(select 1 from public.system_admin_packages p where p.is_trial and p.active);
$function$;
revoke all on function asystent_private.free_trial_blocked(uuid) from public,anon,authenticated;

create or replace function public.get_free_trial_status()
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare caller uuid := auth.uid(); declare org_id uuid; declare claim public.free_trial_claims%rowtype; declare assignment_end timestamptz;
begin
  if caller is null then return jsonb_build_object('status','unavailable','endsAt',null); end if;
  org_id := asystent_private.free_trial_member_organization(caller);
  if org_id is not null and asystent_private.organization_has_paid_plan(org_id, caller) then
    return jsonb_build_object('status','has_plan','endsAt',null);
  end if;
  select * into claim from public.free_trial_claims c where c.user_id = caller;
  if found then
    select a.ends_at into assignment_end from public.system_admin_package_assignments a
      where a.assignment_id = claim.assignment_id and a.starts_at <= now() and a.ends_at > now();
    if assignment_end is not null then return jsonb_build_object('status','active','endsAt',assignment_end); end if;
    return jsonb_build_object('status','used','endsAt',null);
  end if;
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
revoke all on function public.get_free_trial_status() from public,anon;
grant execute on function public.get_free_trial_status() to authenticated;

create or replace function public.start_free_trial()
returns timestamptz language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare caller uuid := auth.uid(); declare org_id uuid; declare pkg public.system_admin_packages%rowtype;
declare trial_start timestamptz := now(); declare trial_end timestamptz := now() + interval '3 days';
declare new_assignment uuid; declare feature text; declare mailbox text;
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

  select * into pkg from public.system_admin_packages p where p.is_trial and p.active limit 1;
  if not found then
    insert into public.system_admin_packages(package_key,name,feature_keys,created_by,is_trial,listed,price_label,offer_description,
      daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit)
    values('trial-3d','Okres próbny',
      (select coalesce(array_agg(f.feature_key order by f.feature_key),'{}') from public.system_feature_flags f where f.feature_key <> 'maintenance_mode'),
      caller,true,false,'0 zł','3 dni pełnego dostępu bez zobowiązań.',40,120,200000,600000)
    on conflict (package_key) do nothing;
    select * into pkg from public.system_admin_packages p where p.is_trial and p.active limit 1;
    if not found then raise exception 'trial_unavailable' using errcode='P0001'; end if;
  end if;

  insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
    values(pkg.package_id,org_id,caller,trial_start,trial_end,caller) returning assignment_id into new_assignment;
  -- free_trial_blocked() guarantees only expired rows can conflict here.
  insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_by)
    values(org_id,caller,coalesce(pkg.daily_request_limit,40),coalesce(pkg.monthly_request_limit,120),coalesce(pkg.daily_token_limit,200000),
      coalesce(pkg.monthly_token_limit,600000),pkg.monthly_cost_limit_usd,trial_start,trial_end,caller)
  on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,
    daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,
    usage_reset_at=null,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
  foreach feature in array pkg.feature_keys loop
    continue when feature = 'maintenance_mode' or not exists(select 1 from public.system_feature_flags f where f.feature_key = feature);
    insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
      values(org_id,caller,feature,true,trial_start,trial_end,caller)
    on conflict(organization_id,user_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=caller,updated_at=now();
  end loop;
  insert into public.free_trial_claims(user_id,organization_id,assignment_id,started_at,ends_at)
    values(caller,org_id,new_assignment,trial_start,trial_end);
  insert into public.free_trial_email_claims(email_hash) values(mailbox) on conflict do nothing;
  insert into public.system_admin_audit(actor_user_id,organization_id,action,after_state)
    values(caller,org_id,'free_trial_started',jsonb_build_object('assignmentId',new_assignment,'packageId',pkg.package_id,'endsAt',trial_end));
  return trial_end;
end
$function$;
revoke all on function public.start_free_trial() from public,anon;
grant execute on function public.start_free_trial() to authenticated;

notify pgrst,'reload schema';
