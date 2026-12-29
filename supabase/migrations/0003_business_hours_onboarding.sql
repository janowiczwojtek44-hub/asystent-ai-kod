-- Align the schema with the current company setup and profile save paths.
-- Additive only: no existing tables, columns, rows, or policies are removed.

alter table public.business_profiles
  add column if not exists phone text not null default '',
  add column if not exists business_email text not null default '',
  add column if not exists additional_info text not null default '',
  add column if not exists onboarding_completed_at timestamptz;

create table if not exists public.business_hours (
  organization_id uuid not null references public.organizations(id),
  weekday smallint not null check (weekday between 1 and 7),
  is_open boolean not null default false,
  opens_at time,
  closes_at time,
  primary key (organization_id, weekday),
  constraint business_hours_open_interval_check
    check (not is_open or (opens_at is not null and closes_at is not null and opens_at < closes_at))
);

alter table public.business_hours enable row level security;

-- 0002_profiles_onboarding.sql may already have created the read policy in a
-- fresh/local migration chain. Preserve an existing policy and add only what is
-- missing; this also makes retrying a partially applied additive migration safe.
do $policies$
begin
  if not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'business_hours'
      and policyname = 'Members can read business hours'
  ) then
    execute $policy$
      create policy "Members can read business hours"
        on public.business_hours
        for select to authenticated
        using (public.is_org_member(organization_id))
    $policy$;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'business_hours'
      and policyname = 'Owners and admins can insert business hours'
  ) then
    execute $policy$
      create policy "Owners and admins can insert business hours"
        on public.business_hours
        for insert to authenticated
        with check (exists (
          select 1
          from public.organization_members m
          where m.organization_id = business_hours.organization_id
            and m.user_id = (select auth.uid())
            and m.role in ('owner', 'admin')
        ))
    $policy$;
  end if;

  if not exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'public' and tablename = 'business_hours'
      and policyname = 'Owners and admins can update business hours'
  ) then
    execute $policy$
      create policy "Owners and admins can update business hours"
        on public.business_hours
        for update to authenticated
        using (exists (
          select 1
          from public.organization_members m
          where m.organization_id = business_hours.organization_id
            and m.user_id = (select auth.uid())
            and m.role in ('owner', 'admin')
        ))
        with check (exists (
          select 1
          from public.organization_members m
          where m.organization_id = business_hours.organization_id
            and m.user_id = (select auth.uid())
            and m.role in ('owner', 'admin')
        ))
    $policy$;
  end if;
end
$policies$;

-- Supabase default privileges can be broad. Grant only the operations used by
-- SELECT and INSERT ... ON CONFLICT DO UPDATE; this also prevents DELETE.
revoke all on table public.business_hours from public, anon, authenticated;
grant select, insert, update on table public.business_hours to authenticated;

-- SECURITY INVOKER keeps table privileges and RLS in force for the caller.
-- The selected organization is explicit and is checked against the caller's
-- owner/admin membership inside the database before any update is made.
create or replace function public.complete_company_onboarding(
  target_organization_id uuid,
  profile_data jsonb,
  hours_data jsonb
)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  actor_id uuid;
  org_id uuid;
  day_item jsonb;
  weekday_text text;
  weekday_number smallint;
  seen_days boolean[] := array[false, false, false, false, false, false, false];
  is_open_value boolean;
  opens_text text;
  closes_text text;
  opens_value time;
  closes_value time;
  day_count integer := 0;
begin
  actor_id := auth.uid();
  if actor_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if profile_data is null or jsonb_typeof(profile_data) is distinct from 'object' then
    raise exception 'Company profile must be a JSON object' using errcode = '22023';
  end if;
  if coalesce(char_length(btrim(profile_data ->> 'business_name')), 0) not between 1 and 120 then
    raise exception 'Company name must contain between 1 and 120 characters' using errcode = '22023';
  end if;

  if hours_data is null or jsonb_typeof(hours_data) is distinct from 'array' then
    raise exception 'Hours must be a JSON array with seven weekdays' using errcode = '22023';
  end if;
  if jsonb_array_length(hours_data) <> 7 then
    raise exception 'Hours must contain exactly seven weekdays' using errcode = '22023';
  end if;

  -- Require exactly one valid entry for each weekday, even for closed days.
  for day_item in
    select entry.value from jsonb_array_elements(hours_data) as entry(value)
  loop
    day_count := day_count + 1;
    if jsonb_typeof(day_item) is distinct from 'object' then
      raise exception 'Each weekday entry must be an object' using errcode = '22023';
    end if;

    weekday_text := day_item ->> 'weekday';
    if jsonb_typeof(day_item -> 'weekday') is distinct from 'number'
       or weekday_text !~ '^[1-7]$' then
      raise exception 'Weekday must be an integer from 1 to 7' using errcode = '22023';
    end if;
    weekday_number := weekday_text::smallint;
    if seen_days[weekday_number] then
      raise exception 'Hours contain a duplicate weekday' using errcode = '22023';
    end if;
    seen_days[weekday_number] := true;

    if jsonb_typeof(day_item -> 'is_open') is distinct from 'boolean' then
      raise exception 'Each weekday must specify whether the business is open' using errcode = '22023';
    end if;
    is_open_value := (day_item ->> 'is_open')::boolean;

    if is_open_value then
      opens_text := day_item ->> 'opens_at';
      closes_text := day_item ->> 'closes_at';
      if jsonb_typeof(day_item -> 'opens_at') is distinct from 'string'
         or jsonb_typeof(day_item -> 'closes_at') is distinct from 'string'
         or opens_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
         or closes_text !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
        raise exception 'Open weekdays require valid 24-hour opening and closing times' using errcode = '22023';
      end if;
      opens_value := opens_text::time;
      closes_value := closes_text::time;
      if opens_value >= closes_value then
        raise exception 'Closing time must be later than opening time' using errcode = '22023';
      end if;
    end if;
  end loop;

  if day_count <> 7 or not (seen_days[1] and seen_days[2] and seen_days[3]
                             and seen_days[4] and seen_days[5] and seen_days[6] and seen_days[7]) then
    raise exception 'Hours must contain each weekday exactly once' using errcode = '22023';
  end if;

  if target_organization_id is null then
    raise exception 'An organization must be selected' using errcode = '22023';
  end if;

  -- The organization ID is user-controlled input. Require membership and
  -- write authority for this exact tenant; never infer it from row ordering.
  select m.organization_id
    into org_id
  from public.organization_members as m
  where m.user_id = actor_id
    and m.organization_id = target_organization_id
    and m.role in ('owner', 'admin');

  if org_id is null then
    raise exception 'Owner or admin permissions are required to save company data' using errcode = '42501';
  end if;

  update public.business_profiles as bp
  set business_name = btrim(profile_data ->> 'business_name'),
      industry = coalesce(profile_data ->> 'industry', ''),
      description = coalesce(profile_data ->> 'description', ''),
      offerings = coalesce(profile_data ->> 'offerings', ''),
      prices = coalesce(profile_data ->> 'prices', ''),
      additional_info = coalesce(profile_data ->> 'additional_info', ''),
      address = coalesce(profile_data ->> 'address', ''),
      phone = coalesce(profile_data ->> 'phone', ''),
      business_email = coalesce(profile_data ->> 'business_email', ''),
      contact_details = coalesce(profile_data ->> 'contact_details', ''),
      website_url = coalesce(profile_data ->> 'website_url', ''),
      opening_hours = coalesce(profile_data ->> 'opening_hours', ''),
      booking_info = coalesce(profile_data ->> 'booking_info', ''),
      faqs = coalesce(profile_data ->> 'faqs', ''),
      customer_service_rules = coalesce(profile_data ->> 'customer_service_rules', ''),
      communication_style = coalesce(profile_data ->> 'communication_style', ''),
      social_links = coalesce(profile_data ->> 'social_links', ''),
      onboarding_completed_at = now(),
      updated_at = now()
  where bp.organization_id = org_id;

  if not found then
    raise exception 'Company profile was not found for the authenticated organization';
  end if;

  -- Upsert all seven days. Closed days are stored explicitly with NULL times;
  -- no existing business-hours rows are deleted.
  insert into public.business_hours (organization_id, weekday, is_open, opens_at, closes_at)
  select org_id,
         h.weekday,
         h.is_open,
         case when h.is_open then h.opens_at::time else null end,
         case when h.is_open then h.closes_at::time else null end
  from jsonb_to_recordset(hours_data) as h(
    weekday smallint,
    is_open boolean,
    opens_at text,
    closes_at text
  )
  on conflict (organization_id, weekday) do update
    set is_open = excluded.is_open,
        opens_at = excluded.opens_at,
        closes_at = excluded.closes_at;
end;
$function$;

-- Keep the old two-argument RPC safe for clients that have not selected an
-- organization, but only when the caller has exactly one membership.
create or replace function public.complete_company_onboarding(profile_data jsonb, hours_data jsonb)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, public
as $function$
declare
  actor_id uuid := auth.uid();
  membership_count integer;
  target_organization_id uuid;
begin
  if actor_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select count(*) into membership_count
  from public.organization_members as m
  where m.user_id = actor_id;

  if membership_count <> 1 then
    raise exception 'Select an organization before saving company data' using errcode = '22023';
  end if;

  select m.organization_id into target_organization_id
  from public.organization_members as m
  where m.user_id = actor_id;

  perform public.complete_company_onboarding(target_organization_id, profile_data, hours_data);
end;
$function$;

revoke all on function public.complete_company_onboarding(uuid, jsonb, jsonb) from public, anon;
grant execute on function public.complete_company_onboarding(uuid, jsonb, jsonb) to authenticated;
revoke all on function public.complete_company_onboarding(jsonb, jsonb) from public, anon;
grant execute on function public.complete_company_onboarding(jsonb, jsonb) to authenticated;

notify pgrst, 'reload schema';
