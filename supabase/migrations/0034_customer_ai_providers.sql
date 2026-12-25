-- Per-organization BYOK provider configuration. Credentials are encrypted by
-- the application before they reach this private schema; never expose rows to clients.
do $preflight$
begin
  if to_regnamespace('asystent_private') is null
    or to_regclass('public.organizations') is null
    or to_regclass('public.ai_usage') is null
    or to_regclass('public.system_admins') is null then
    raise exception '0034 requires tenant, AI usage and system-admin foundations';
  end if;
  if to_regclass('public.organization_ai_providers') is not null
    or to_regclass('public.ai_provider_controls') is not null then
    raise exception '0034 provider objects already exist; reconcile migration history';
  end if;
end
$preflight$;

create table public.ai_provider_controls (
  provider text primary key check (provider in ('openrouter')),
  enabled boolean not null default false,
  experimental boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
insert into public.ai_provider_controls(provider,enabled,experimental)
values ('openrouter',false,true);

create table public.ai_provider_model_controls (
  provider text not null references public.ai_provider_controls(provider) on delete cascade,
  model text not null check (char_length(model) between 1 and 180),
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key(provider,model)
);

create table public.organization_ai_providers (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null references public.ai_provider_controls(provider) on delete restrict,
  encrypted_api_key text not null check (char_length(encrypted_api_key) between 40 and 12000),
  model text not null check (char_length(model) between 1 and 180),
  connection_status text not null default 'not_tested' check (connection_status in ('not_tested','connected','error')),
  last_tested_at timestamptz,
  last_used_at timestamptz,
  last_error_code text check (last_error_code is null or char_length(last_error_code) <= 80),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  primary key(organization_id,provider)
);

create table public.ai_provider_audit (
  audit_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  provider text not null,
  action text not null check (action in ('connected','key_changed','tested','disconnected','request_succeeded','request_failed')),
  model text,
  error_code text check (error_code is null or char_length(error_code) <= 80),
  created_at timestamptz not null default now()
);
create index ai_provider_audit_org_created_idx on public.ai_provider_audit(organization_id,created_at desc);

create table public.ai_provider_admin_audit (
  audit_id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references auth.users(id) on delete set null,
  provider text not null,
  model text,
  action text not null check (action in ('provider_enabled','provider_disabled','model_enabled','model_disabled')),
  created_at timestamptz not null default now()
);

alter table public.ai_usage add column provider text check (provider is null or provider in ('openrouter'));
alter table public.ai_usage add column provider_cost_usd numeric(12,6) check (provider_cost_usd is null or provider_cost_usd >= 0);
create index ai_usage_provider_org_created_idx on public.ai_usage(provider,organization_id,created_at desc) where provider is not null;

-- Customer-owned free-model calls consume the existing request/token quotas but
-- are not a platform expense. Keep platform and organization request limits
-- atomic while skipping only server-side cost-budget reservation for BYOK.
create or replace function public.reserve_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer,target_model text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare actor_role text; declare org_request_limit integer; declare org_token_limit bigint; declare org_daily_request_limit integer; declare org_daily_token_limit bigint; declare org_cost_limit numeric;
declare user_request_limit integer; declare user_token_limit integer; declare user_daily_request_limit integer; declare user_daily_token_limit bigint; declare user_cost_limit numeric;
declare used_requests bigint; declare used_tokens bigint; declare active_requests bigint; declare active_tokens bigint; declare daily_requests bigint; declare daily_tokens bigint;
declare user_used_requests bigint; declare user_used_tokens bigint; declare user_active_requests bigint; declare user_active_tokens bigint; declare user_daily_used bigint; declare user_daily_token_used bigint;
declare reservation_id uuid; declare estimated_cost numeric:=0; declare price_per_token numeric; declare month_start timestamptz:=date_trunc('month',now()); declare day_start timestamptz:=date_trunc('day',now()); declare platform_budget numeric; declare platform_used numeric; declare platform_reserved numeric;
declare org_reset_at timestamptz; declare user_reset_at timestamptz; declare org_package_start timestamptz; declare user_limit_start timestamptz; declare org_usage_start timestamptz; declare user_usage_start timestamptz;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id or reserved_tokens is null or reserved_tokens not between 0 and 50000
    or not asystent_private.is_org_member(target_organization_id) then raise exception 'Active organization membership required' using errcode='42501'; end if;
  select m.role into actor_role from public.organization_members m where m.organization_id=target_organization_id and m.user_id=actor_user_id;
  if actor_role not in ('owner','admin') then raise exception 'Owner or administrator required' using errcode='42501'; end if;
  if not public.system_admin_feature_access(actor_user_id,target_organization_id,actor_user_id,'ai_generation') then raise exception 'AI generation feature is disabled' using errcode='42501'; end if;
  insert into public.organization_ai_limits(organization_id) values(target_organization_id) on conflict do nothing;
  select daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,usage_reset_at,package_starts_at into org_daily_request_limit,org_request_limit,org_daily_token_limit,org_token_limit,org_cost_limit,org_reset_at,org_package_start
    from public.organization_ai_limits where organization_id=target_organization_id and (package_starts_at is null or package_starts_at<=now()) and (package_ends_at is null or package_ends_at>now()) for update;
  org_usage_start:=greatest(month_start,coalesce(org_reset_at,'-infinity'::timestamptz),coalesce(org_package_start,'-infinity'::timestamptz));
  insert into public.user_ai_limits(organization_id,user_id,updated_by) values(target_organization_id,actor_user_id,actor_user_id) on conflict do nothing;
  select daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,usage_reset_at,starts_at into user_daily_request_limit,user_request_limit,user_daily_token_limit,user_token_limit,user_cost_limit,user_reset_at,user_limit_start
    from public.user_ai_limits where organization_id=target_organization_id and user_id=actor_user_id and starts_at<=now() and (ends_at is null or ends_at>now()) for update;
  user_usage_start:=greatest(month_start,coalesce(user_reset_at,'-infinity'::timestamptz),coalesce(user_limit_start,'-infinity'::timestamptz));
  select count(*),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0),count(*) filter(where u.created_at>=greatest(day_start,org_usage_start)),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint) filter(where u.created_at>=greatest(day_start,org_usage_start)),0)
    into used_requests,used_tokens,daily_requests,daily_tokens from public.ai_usage u where u.organization_id=target_organization_id and u.created_at>=org_usage_start;
  select count(*),coalesce(sum(r.reserved_tokens),0) into active_requests,active_tokens from public.ai_usage_reservations r where r.organization_id=target_organization_id and r.status='pending' and r.expires_at>now();
  select count(*),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0),count(*) filter(where u.created_at>=greatest(day_start,user_usage_start)),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint) filter(where u.created_at>=greatest(day_start,user_usage_start)),0)
    into user_used_requests,user_used_tokens,user_daily_used,user_daily_token_used from public.ai_usage u where u.organization_id=target_organization_id and u.user_id=actor_user_id and u.created_at>=user_usage_start;
  select count(*),coalesce(sum(r.reserved_tokens),0) into user_active_requests,user_active_tokens from public.ai_usage_reservations r where r.organization_id=target_organization_id and r.user_id=actor_user_id and r.status='pending' and r.expires_at>now();
  if org_request_limit is not null and used_requests+active_requests>=org_request_limit then raise exception 'Monthly AI request limit reached' using errcode='54000'; end if;
  if user_request_limit is not null and user_used_requests+user_active_requests>=user_request_limit then raise exception 'Monthly AI request limit reached' using errcode='54000'; end if;
  if org_daily_request_limit is not null and daily_requests+active_requests>=org_daily_request_limit then raise exception 'Daily AI request limit reached' using errcode='54000'; end if;
  if user_daily_request_limit is not null and user_daily_used+user_active_requests>=user_daily_request_limit then raise exception 'Daily AI request limit reached' using errcode='54000'; end if;
  if org_token_limit is not null and used_tokens+active_tokens+reserved_tokens>org_token_limit then raise exception 'Monthly AI token limit reached' using errcode='54000'; end if;
  if user_token_limit is not null and user_used_tokens+user_active_tokens+reserved_tokens>user_token_limit then raise exception 'Monthly AI token limit reached' using errcode='54000'; end if;
  if org_daily_token_limit is not null and daily_tokens+active_tokens+reserved_tokens>org_daily_token_limit then raise exception 'Daily AI token limit reached' using errcode='54000'; end if;
  if user_daily_token_limit is not null and user_daily_token_used+user_active_tokens+reserved_tokens>user_daily_token_limit then raise exception 'Daily AI token limit reached' using errcode='54000'; end if;
  if coalesce(target_model,'') not like 'byok:openrouter:%' and (org_cost_limit is not null or user_cost_limit is not null or exists(select 1 from public.system_ai_platform_budget where singleton=true and monthly_budget_usd is not null)) then
    if exists(select 1 from public.system_ai_platform_budget b where b.singleton=true and b.monthly_budget_usd is not null and exists(select 1 from public.ai_usage u where u.created_at>=month_start and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null))
      or org_cost_limit is not null and exists(select 1 from public.ai_usage u where u.organization_id=target_organization_id and u.created_at>=org_usage_start and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null)
      or user_cost_limit is not null and exists(select 1 from public.ai_usage u where u.organization_id=target_organization_id and u.user_id=actor_user_id and u.created_at>=user_usage_start and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null) then raise exception 'Historical AI cost is unknown; cost limit cannot be enforced safely' using errcode='54000'; end if;
    select greatest(input_cost_per_million,output_cost_per_million)/1000000 into price_per_token from public.system_ai_model_pricing where model=target_model and effective_from<=now() and (effective_until is null or effective_until>now());
    if price_per_token is null then raise exception 'AI model pricing is required to enforce cost budget' using errcode='54000'; end if;
    estimated_cost:=50000*price_per_token;
    if org_cost_limit is not null then
      select coalesce(sum(estimated_cost_usd),0) into platform_used from public.ai_usage where organization_id=target_organization_id and created_at>=org_usage_start;
      select coalesce(sum(reserved_cost_usd),0) into platform_reserved from public.ai_usage_reservations where organization_id=target_organization_id and status='pending' and expires_at>now();
      if platform_used+platform_reserved+estimated_cost>org_cost_limit then raise exception 'Organization AI cost limit reached' using errcode='54000'; end if;
    end if;
    if user_cost_limit is not null then
      select coalesce(sum(estimated_cost_usd),0) into platform_used from public.ai_usage where organization_id=target_organization_id and user_id=actor_user_id and created_at>=user_usage_start;
      select coalesce(sum(reserved_cost_usd),0) into platform_reserved from public.ai_usage_reservations where organization_id=target_organization_id and user_id=actor_user_id and status='pending' and expires_at>now();
      if platform_used+platform_reserved+estimated_cost>user_cost_limit then raise exception 'User AI cost limit reached' using errcode='54000'; end if;
    end if;
    select monthly_budget_usd into platform_budget from public.system_ai_platform_budget where singleton=true for update;
    if platform_budget is not null then
      select coalesce(sum(estimated_cost_usd),0) into platform_used from public.ai_usage where created_at>=month_start;
      select coalesce(sum(reserved_cost_usd),0) into platform_reserved from public.ai_usage_reservations where status='pending' and expires_at>now();
      if platform_used+platform_reserved+estimated_cost>platform_budget then raise exception 'Platform AI budget reached' using errcode='54000'; end if;
    end if;
  end if;
  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens,reserved_cost_usd) values(target_organization_id,actor_user_id,reserved_tokens,estimated_cost) returning id into reservation_id;
  return reservation_id;
end
$function$;
revoke all on function public.reserve_ai_usage(uuid,uuid,integer,text) from public,anon,service_role;
grant execute on function public.reserve_ai_usage(uuid,uuid,integer,text) to authenticated;

alter table public.ai_provider_controls enable row level security;
alter table public.ai_provider_controls force row level security;
alter table public.ai_provider_model_controls enable row level security;
alter table public.ai_provider_model_controls force row level security;
alter table public.organization_ai_providers enable row level security;
alter table public.organization_ai_providers force row level security;
alter table public.ai_provider_audit enable row level security;
alter table public.ai_provider_audit force row level security;
alter table public.ai_provider_admin_audit enable row level security;
alter table public.ai_provider_admin_audit force row level security;
revoke all on public.ai_provider_controls,public.ai_provider_model_controls,public.ai_provider_admin_audit from public,anon,authenticated,service_role;
revoke all on public.organization_ai_providers,public.ai_provider_audit from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.ai_provider_controls,public.ai_provider_model_controls,public.ai_provider_admin_audit to service_role;
grant select,insert,update,delete on public.organization_ai_providers,public.ai_provider_audit to service_role;
comment on table public.organization_ai_providers is 'Encrypted customer-owned AI credentials. RLS is forced and browser roles have no table grants.';
comment on column public.organization_ai_providers.encrypted_api_key is 'Application-encrypted AES-256-GCM envelope; key material is held only in server environment secrets.';
notify pgrst,'reload schema';
