-- Etap 1: izolacja tenantów i profil firmy. Uruchom w Supabase SQL Editor.
create extension if not exists pgcrypto;

create table if not exists public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 120),
  created_at timestamptz not null default now()
);
create table if not exists public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner','admin','member')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index if not exists organization_members_user_idx on public.organization_members(user_id);

create table if not exists public.business_profiles (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  business_name text not null default '',
  industry text not null default '',
  description text not null default '',
  offerings text not null default '',
  prices text not null default '',
  opening_hours text not null default '',
  address text not null default '',
  contact_details text not null default '',
  booking_info text not null default '',
  faqs text not null default '',
  customer_service_rules text not null default '',
  communication_style text not null default '',
  website_url text not null default '',
  social_links text not null default '',
  updated_at timestamptz not null default now()
);

create or replace function public.is_org_member(target uuid)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.organization_members m where m.organization_id = target and m.user_id = (select auth.uid())) $$;
revoke all on function public.is_org_member(uuid) from public;
grant execute on function public.is_org_member(uuid) to authenticated;

alter table public.organizations enable row level security;
alter table public.organization_members enable row level security;
alter table public.business_profiles enable row level security;

create policy "Members can view their organizations" on public.organizations for select to authenticated using (public.is_org_member(id));
create policy "Members can view memberships in their organizations" on public.organization_members for select to authenticated using (public.is_org_member(organization_id));
create policy "Users can view their own memberships" on public.organization_members for select to authenticated using (user_id = (select auth.uid()));
create policy "Owners can rename their organization" on public.organizations for update to authenticated using (exists (select 1 from public.organization_members m where m.organization_id = organizations.id and m.user_id = (select auth.uid()) and m.role = 'owner')) with check (exists (select 1 from public.organization_members m where m.organization_id = organizations.id and m.user_id = (select auth.uid()) and m.role = 'owner'));
create policy "Members can view business profile" on public.business_profiles for select to authenticated using (public.is_org_member(organization_id));
create policy "Owners and admins can edit business profile" on public.business_profiles for all to authenticated using (exists (select 1 from public.organization_members m where m.organization_id = business_profiles.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin'))) with check (exists (select 1 from public.organization_members m where m.organization_id = business_profiles.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')));

-- Konto startowe otrzymuje prywatną firmę i pusty profil. Trigger działa atomowo przy rejestracji.
create or replace function public.create_initial_organization()
returns trigger language plpgsql security definer set search_path = public
as $$
declare new_org uuid;
begin
  insert into public.organizations(name) values ('Moja firma') returning id into new_org;
  insert into public.organization_members(organization_id, user_id, role) values (new_org, new.id, 'owner');
  insert into public.business_profiles(organization_id) values (new_org);
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_organization on auth.users;
create trigger on_auth_user_created_organization after insert on auth.users for each row execute procedure public.create_initial_organization();
