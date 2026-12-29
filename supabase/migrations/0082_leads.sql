-- Leady: firmy znalezione w OpenStreetMap, zapisane przez firmę na własną listę.
-- Pierwszą wiadomość pisze AI, ale wysyła zawsze właściciel ze swojej poczty,
-- więc tabela przechowuje tylko szkic i status kontaktu (w tym „nie kontaktować”).
-- lead_searches to pamięć podręczna wyników i licznik dziennego limitu wyszukiwań;
-- czyta i pisze ją wyłącznie serwer (service_role).

insert into public.system_feature_flags(feature_key,enabled,description)
values('leads',true,'Leady: szukanie firm w okolicy (OpenStreetMap) i pierwsza wiadomość od AI')
on conflict (feature_key) do update set description=excluded.description;

create table public.leads (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  source text not null default 'osm' check (source in ('osm','manual')),
  source_ref text not null check (char_length(source_ref) between 1 and 60),
  name text not null check (char_length(name) between 1 and 200),
  category text not null default '' check (char_length(category) <= 80),
  address text not null default '' check (char_length(address) <= 300),
  website text not null default '' check (char_length(website) <= 300),
  phone text not null default '' check (char_length(phone) <= 60),
  email text not null default '' check (char_length(email) <= 200),
  status text not null default 'nowy' check (status in ('nowy','napisano','odpowiedzial','nie_kontaktowac')),
  note text not null default '' check (char_length(note) <= 1000),
  message_subject text not null default '' check (char_length(message_subject) <= 200),
  message_body text not null default '' check (char_length(message_body) <= 4000),
  contacted_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, source, source_ref)
);
create index leads_org_status_idx on public.leads(organization_id, status, created_at desc);
create index leads_org_contacted_idx on public.leads(organization_id, contacted_at) where contacted_at is not null;

create table public.lead_searches (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  query_key text not null check (char_length(query_key) between 1 and 300),
  results jsonb not null default '[]'::jsonb check (jsonb_typeof(results)='array'),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index lead_searches_org_idx on public.lead_searches(organization_id, created_at desc);
create index lead_searches_key_idx on public.lead_searches(organization_id, query_key, created_at desc);

-- Czy bieżący użytkownik ma funkcję „leads” w tej firmie. Nie rzuca wyjątku,
-- więc nadaje się do polityk RLS (obca firma = false).
create function asystent_private.leads_access(target_organization_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare system_enabled boolean; declare has_user_override boolean; declare user_enabled boolean;
declare has_org_entitlement boolean; declare org_enabled boolean;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id)
    or not asystent_private.organization_access_is_enabled(target_organization_id) then return false; end if;
  select enabled into system_enabled from public.system_feature_flags where feature_key='leads';
  if not coalesce(system_enabled,false) then return false; end if;
  select true,e.enabled into has_user_override,user_enabled from public.user_feature_overrides e
    where e.organization_id=target_organization_id and e.user_id=auth.uid() and e.feature_key='leads'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if coalesce(has_user_override,false) then return user_enabled; end if;
  select true,e.enabled into has_org_entitlement,org_enabled from public.organization_feature_entitlements e
    where e.organization_id=target_organization_id and e.feature_key='leads'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(has_org_entitlement,false) and coalesce(org_enabled,false);
end
$function$;
revoke all on function asystent_private.leads_access(uuid) from public, anon;
grant execute on function asystent_private.leads_access(uuid) to authenticated, service_role;

alter table public.leads enable row level security;
alter table public.leads force row level security;
alter table public.lead_searches enable row level security;
alter table public.lead_searches force row level security;

revoke all on public.leads, public.lead_searches from public, anon, authenticated;
grant select, insert, update, delete on public.leads to authenticated;
grant all on public.leads, public.lead_searches to service_role;

create policy leads_member_read on public.leads for select to authenticated
  using (asystent_private.leads_access(organization_id));
create policy leads_admin_write on public.leads for all to authenticated
  using (asystent_private.leads_access(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=leads.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.leads_access(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=leads.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));
-- lead_searches: brak polityk dla authenticated — tylko serwer.

create function public.touch_leads_updated_at() returns trigger language plpgsql set search_path=pg_catalog,public
as $$ begin new.updated_at := now(); return new; end $$;
create trigger leads_touch_updated_at before update on public.leads for each row execute function public.touch_leads_updated_at();

-- Leady należą do oferty ze skrzynką: każdy pakiet ze skrzynką i okres próbny.
update public.system_admin_packages set feature_keys = array_append(feature_keys,'leads')
where ('gmail' = any(feature_keys) or is_trial) and not ('leads' = any(feature_keys));

insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select a.organization_id,'leads',true,a.starts_at,a.ends_at,a.assigned_by
from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
where a.user_id is null and 'leads' = any(p.feature_keys) and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_at=now();

insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
select a.organization_id,a.user_id,'leads',true,a.starts_at,a.ends_at,a.assigned_by
from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
where a.user_id is not null and 'leads' = any(p.feature_keys) and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
on conflict (organization_id,user_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_at=now();

notify pgrst,'reload schema';
