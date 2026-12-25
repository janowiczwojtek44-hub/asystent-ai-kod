-- Profiles and the persisted five-step company setup flow.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists "Users can read their own profile" on public.profiles;
create policy "Users can read their own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
drop policy if exists "Users can edit their own profile" on public.profiles;
create policy "Users can edit their own profile" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

alter table public.business_profiles add column if not exists phone text not null default '';
alter table public.business_profiles add column if not exists business_email text not null default '';
alter table public.business_profiles add column if not exists additional_info text not null default '';
alter table public.business_profiles add column if not exists onboarding_completed_at timestamptz;

create table if not exists public.business_hours (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  weekday smallint not null check (weekday between 1 and 7),
  is_open boolean not null default false,
  opens_at time,
  closes_at time,
  primary key (organization_id, weekday),
  check ((is_open = false) or (opens_at is not null and closes_at is not null and opens_at < closes_at))
);
alter table public.business_hours enable row level security;
drop policy if exists "Members can read business hours" on public.business_hours;
create policy "Members can read business hours" on public.business_hours for select to authenticated using (public.is_org_member(organization_id));
drop policy if exists "Owners and admins can edit business hours" on public.business_hours;
create policy "Owners and admins can edit business hours" on public.business_hours for all to authenticated using (exists (select 1 from public.organization_members m where m.organization_id = business_hours.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin'))) with check (exists (select 1 from public.organization_members m where m.organization_id = business_hours.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')));

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles(id, display_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', '')) on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert on auth.users for each row execute procedure public.handle_new_user();
insert into public.profiles(id, display_name)
select u.id, coalesce(u.raw_user_meta_data->>'full_name', '') from auth.users u
on conflict (id) do nothing;

-- Atomic save: profile, company name, opening days and completion state commit together.
create or replace function public.complete_company_onboarding(profile_data jsonb, hours_data jsonb)
returns void language plpgsql security invoker set search_path = public
as $$
declare org_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select m.organization_id into org_id from public.organization_members m
    where m.user_id = auth.uid() and m.role in ('owner','admin') order by m.created_at limit 1;
  if org_id is null then raise exception 'Company membership not found'; end if;
  if coalesce(trim(profile_data->>'business_name'), '') = '' then raise exception 'Company name is required'; end if;

  update public.business_profiles set
    business_name = trim(profile_data->>'business_name'),
    industry = coalesce(profile_data->>'industry', ''),
    description = coalesce(profile_data->>'description', ''),
    offerings = coalesce(profile_data->>'offerings', ''),
    prices = coalesce(profile_data->>'prices', ''),
    additional_info = coalesce(profile_data->>'additional_info', ''),
    address = coalesce(profile_data->>'address', ''),
    phone = coalesce(profile_data->>'phone', ''),
    business_email = coalesce(profile_data->>'business_email', ''),
    contact_details = coalesce(profile_data->>'contact_details', ''),
    website_url = coalesce(profile_data->>'website_url', ''),
    opening_hours = coalesce(profile_data->>'opening_hours', ''),
    booking_info = coalesce(profile_data->>'booking_info', ''),
    faqs = coalesce(profile_data->>'faqs', ''),
    customer_service_rules = coalesce(profile_data->>'customer_service_rules', ''),
    communication_style = coalesce(profile_data->>'communication_style', ''),
    social_links = coalesce(profile_data->>'social_links', ''),
    onboarding_completed_at = now(),
    updated_at = now()
  where organization_id = org_id;
  if not found then raise exception 'Company profile not found'; end if;

  update public.organizations set name = trim(profile_data->>'business_name') where id = org_id;
  delete from public.business_hours where organization_id = org_id;
  insert into public.business_hours(organization_id, weekday, is_open, opens_at, closes_at)
  select org_id, h.weekday, h.is_open, case when h.is_open then h.opens_at::time else null end,
    case when h.is_open then h.closes_at::time else null end
  from jsonb_to_recordset(hours_data) as h(weekday smallint, is_open boolean, opens_at text, closes_at text);
end;
$$;
revoke all on function public.complete_company_onboarding(jsonb, jsonb) from public;
grant execute on function public.complete_company_onboarding(jsonb, jsonb) to authenticated;

-- Refresh PostgREST's function/schema cache so the new RPC is immediately available.
notify pgrst, 'reload schema';
