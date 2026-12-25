-- Privacy settings per organization: "EU only" restricts AI processing to
-- providers that process data inside the EEA (currently Mistral, France).
create table if not exists public.organization_privacy_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  ai_eu_only boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.organization_privacy_settings enable row level security;

create policy "Members can view privacy settings" on public.organization_privacy_settings
  for select to authenticated using (asystent_private.is_org_member(organization_id));

-- Writes go through the server API (service role) after an owner/admin check.
revoke all on public.organization_privacy_settings from anon, authenticated;
grant select on public.organization_privacy_settings to authenticated;
grant select, insert, update on public.organization_privacy_settings to service_role;
