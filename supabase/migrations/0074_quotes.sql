-- Automatic quotes: price list (services + modifiers as structured JSON rules),
-- quote settings, quotes with a frozen copy of priced lines, and their history.
-- Amounts are integer grosze; VAT in basis points (2300 = 23%).
-- Public offer links store only a SHA-256 hash of a 32-byte random token and
-- are read server-side with the service role: anon has no access to any table.

insert into public.system_feature_flags(feature_key,enabled,description)
values('quotes',true,'Wyceny i oferty: cennik, automatyczne wyceny z AI, PDF i link dla klienta')
on conflict (feature_key) do update set description=excluded.description;

create table public.quote_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  min_order_gr integer not null default 0 check (min_order_gr between 0 and 10000000000),
  validity_days smallint not null default 14 check (validity_days between 1 and 365),
  approval_required boolean not null default true,
  followup_days smallint check (followup_days is null or followup_days between 1 and 60),
  payment_terms text not null default '' check (char_length(payment_terms) <= 600),
  offer_notes text not null default '' check (char_length(offer_notes) <= 2000),
  tax_id text not null default '' check (char_length(tax_id) <= 20),
  bank_account text not null default '' check (char_length(bank_account) <= 40),
  logo_url text check (logo_url is null or (char_length(logo_url) <= 600 and logo_url ~ '^https://')),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table public.quote_services (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  description text not null default '' check (char_length(description) <= 600),
  unit text not null check (unit in ('szt','m2','mb','godz','km','kg','dzien','projekt','usluga')),
  pricing_mode text not null default 'fixed' check (pricing_mode in ('fixed','range')),
  base_price_gr integer not null default 0 check (base_price_gr between 0 and 10000000000),
  range_min_gr integer check (range_min_gr is null or range_min_gr >= 0),
  range_max_gr integer check (range_max_gr is null or range_max_gr >= 0),
  vat_bp smallint not null default 2300 check (vat_bp in (0,500,800,2300)),
  quantity_param text check (quantity_param is null or quantity_param ~ '^[a-z][a-z0-9_]{0,39}$'),
  parameters jsonb not null default '[]'::jsonb check (jsonb_typeof(parameters)='array' and jsonb_array_length(parameters) <= 12),
  modifiers jsonb not null default '[]'::jsonb check (jsonb_typeof(modifiers)='array' and jsonb_array_length(modifiers) <= 20),
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (pricing_mode='fixed' or (range_min_gr is not null and range_max_gr is not null and range_max_gr >= range_min_gr)),
  unique (organization_id, id)
);
create index quote_services_org_idx on public.quote_services(organization_id, active, sort_order);

create table public.quotes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  number text not null check (char_length(number) between 1 and 40),
  status text not null default 'szkic' check (status in ('szkic','do_zatwierdzenia','wyslana','otwarta','zaakceptowana','odrzucona','wygasla','wymaga_recznej_wyceny')),
  service_id uuid references public.quote_services(id) on delete set null,
  service_name text not null default '' check (char_length(service_name) <= 120),
  customer_name text not null default '' check (char_length(customer_name) <= 200),
  customer_contact text not null default '' check (char_length(customer_contact) <= 300),
  channel text not null default 'manual' check (char_length(channel) between 1 and 40),
  inbox_case_id uuid references public.inbox_cases(id) on delete set null,
  thread_key text check (thread_key is null or char_length(thread_key) <= 600),
  request_summary text not null default '' check (char_length(request_summary) <= 1200),
  params jsonb not null default '{}'::jsonb check (jsonb_typeof(params)='object'),
  missing_params text[] not null default '{}',
  lines jsonb not null default '[]'::jsonb check (jsonb_typeof(lines)='array'),
  vat_bp smallint check (vat_bp is null or vat_bp in (0,500,800,2300)),
  net_gr integer check (net_gr is null or net_gr >= 0),
  vat_gr integer check (vat_gr is null or vat_gr >= 0),
  gross_gr integer check (gross_gr is null or gross_gr >= 0),
  range_min_gross_gr integer check (range_min_gross_gr is null or range_min_gross_gr >= 0),
  manual_price boolean not null default false,
  notes text not null default '' check (char_length(notes) <= 2000),
  customer_message text not null default '' check (char_length(customer_message) <= 2000),
  valid_until timestamptz,
  public_token_hash text unique check (public_token_hash is null or public_token_hash ~ '^[0-9a-f]{64}$'),
  sent_at timestamptz,
  opened_at timestamptz,
  responded_at timestamptz,
  followup_sent_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, number)
);
create index quotes_org_status_idx on public.quotes(organization_id, status, created_at desc);
create index quotes_thread_idx on public.quotes(organization_id, thread_key) where status in ('szkic','wymaga_recznej_wyceny');
create index quotes_due_idx on public.quotes(valid_until) where status in ('wyslana','otwarta');

create table public.quote_events (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  quote_id uuid not null references public.quotes(id) on delete cascade,
  event_type text not null check (event_type ~ '^[a-z_]{2,40}$'),
  details jsonb not null default '{}'::jsonb,
  actor_user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index quote_events_quote_idx on public.quote_events(quote_id, created_at);

-- Sequential, per-organisation offer numbers: OF/2026/0001.
create function public.next_quote_number(target_organization_id uuid)
returns text language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare year_part text := to_char(now() at time zone 'Europe/Warsaw','YYYY'); declare next_no integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('quote-number:'||target_organization_id::text, 0));
  select coalesce(max(nullif(split_part(q.number,'/',3),'')::integer),0)+1 into next_no
    from public.quotes q where q.organization_id=target_organization_id and q.number like 'OF/'||year_part||'/%' and split_part(q.number,'/',3) ~ '^\d+$';
  return 'OF/'||year_part||'/'||lpad(next_no::text,4,'0');
end
$function$;
revoke all on function public.next_quote_number(uuid) from public,anon,authenticated;
grant execute on function public.next_quote_number(uuid) to service_role;

alter table public.quote_settings enable row level security;
alter table public.quote_settings force row level security;
alter table public.quote_services enable row level security;
alter table public.quote_services force row level security;
alter table public.quotes enable row level security;
alter table public.quotes force row level security;
alter table public.quote_events enable row level security;
alter table public.quote_events force row level security;

revoke all on public.quote_settings, public.quote_services, public.quotes, public.quote_events from public, anon, authenticated;
grant select, insert, update on public.quote_settings to authenticated;
grant select, insert, update, delete on public.quote_services to authenticated;
grant select, update on public.quotes to authenticated;
grant select on public.quote_events to authenticated;
grant all on public.quote_settings, public.quote_services, public.quotes, public.quote_events to service_role;

create policy quote_settings_member_read on public.quote_settings for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy quote_settings_admin_write on public.quote_settings for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=quote_settings.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=quote_settings.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));

create policy quote_services_member_read on public.quote_services for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy quote_services_admin_write on public.quote_services for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=quote_services.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=quote_services.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));

create policy quotes_member_read on public.quotes for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy quotes_admin_update on public.quotes for update to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=quotes.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=quotes.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));

create policy quote_events_member_read on public.quote_events for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));

-- Quotes belong to the inbox offer: every package with the inbox gets them,
-- including currently active assignments (same materialisation as package edits).
update public.system_admin_packages set feature_keys = array_append(feature_keys,'quotes')
where ('gmail' = any(feature_keys) or is_trial) and not ('quotes' = any(feature_keys));

insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select a.organization_id,'quotes',true,a.starts_at,a.ends_at,a.assigned_by
from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
where a.user_id is null and 'quotes' = any(p.feature_keys) and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
on conflict (organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_at=now();

insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
select a.organization_id,a.user_id,'quotes',true,a.starts_at,a.ends_at,a.assigned_by
from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
where a.user_id is not null and 'quotes' = any(p.feature_keys) and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
on conflict (organization_id,user_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_at=now();

notify pgrst,'reload schema';
