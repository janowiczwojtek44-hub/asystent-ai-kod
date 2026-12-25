-- System-admin customer management, feature entitlements, packages and extended AI quotas.
-- Additive by design: preserves existing usage, users and tenant records.
do $preflight$
begin
  if to_regclass('public.system_admins') is null
    or to_regclass('public.system_admin_audit') is null
    or to_regclass('public.organization_ai_limits') is null
    or to_regclass('public.ai_usage_reservations') is null
    or to_regclass('public.ai_usage') is null
    or to_regclass('public.organization_members') is null
    or to_regclass('public.organizations') is null
    or to_regprocedure('public.is_system_admin(uuid)') is null
    or to_regprocedure('asystent_private.organization_access_is_enabled(uuid)') is null
    or to_regprocedure('asystent_private.is_org_member(uuid)') is null then
    raise exception '0030 requires tenant migrations 0001/0006/0018, system-admin migrations 0016/0017, and AI limit migration 0024';
  end if;
  if to_regclass('public.system_feature_flags') is not null or to_regclass('public.organization_feature_entitlements') is not null
    or to_regclass('public.user_feature_overrides') is not null or to_regclass('public.user_ai_limits') is not null
    or to_regclass('public.system_ai_model_pricing') is not null or to_regclass('public.system_ai_platform_budget') is not null
    or to_regclass('public.system_admin_packages') is not null or to_regclass('public.system_admin_package_assignments') is not null
    or to_regclass('public.system_admin_payments') is not null or to_regclass('public.system_admin_customer_notes') is not null
    or exists(select 1 from information_schema.columns where table_schema='public' and table_name='organization_ai_limits' and column_name='daily_request_limit')
    or exists(select 1 from information_schema.columns where table_schema='public' and table_name='ai_usage_reservations' and column_name='reserved_cost_usd') then
    raise exception '0030 objects already exist; reconcile before applying';
  end if;
end
$preflight$;

create table public.system_feature_flags (
  feature_key text primary key check (feature_key ~ '^[a-z][a-z0-9_]{1,63}$'),
  enabled boolean not null default false,
  description text not null default '' check (char_length(description) <= 300),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete restrict
);
insert into public.system_feature_flags(feature_key,enabled,description) values
  ('ai_generation',true,'Generowanie i poprawianie treści przez AI'),
  ('social_publish',false,'Publikowanie i harmonogram postów'),
  ('google_calendar',false,'Google Calendar'),
  ('gmail',false,'Skrzynka Gmail'),
  ('autoreklama',false,'Moduł szkiców autoreklamy');

create table public.organization_feature_entitlements (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  feature_key text not null references public.system_feature_flags(feature_key) on delete restrict,
  enabled boolean not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  note text not null default '' check (char_length(note) <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  primary key (organization_id,feature_key),
  check (ends_at is null or ends_at > starts_at)
);
create table public.user_feature_overrides (
  organization_id uuid not null,
  user_id uuid not null references auth.users(id) on delete restrict,
  feature_key text not null references public.system_feature_flags(feature_key) on delete restrict,
  enabled boolean not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  note text not null default '' check (char_length(note) <= 1000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  primary key (organization_id,user_id,feature_key),
  foreign key (organization_id,user_id) references public.organization_members(organization_id,user_id) on delete restrict,
  check (ends_at is null or ends_at > starts_at)
);

alter table public.organization_ai_limits
  add column daily_request_limit integer check (daily_request_limit is null or daily_request_limit between 0 and 100000),
  add column daily_token_limit bigint check (daily_token_limit is null or daily_token_limit between 0 and 100000000),
  add column monthly_cost_limit_usd numeric(12,6) check (monthly_cost_limit_usd is null or monthly_cost_limit_usd >= 0),
  add column package_starts_at timestamptz,
  add column package_ends_at timestamptz,
  add column usage_reset_at timestamptz,
  add constraint organization_ai_limits_package_dates_check check (package_ends_at is null or package_starts_at is null or package_ends_at > package_starts_at);

create table public.user_ai_limits (
  organization_id uuid not null,
  user_id uuid not null,
  daily_request_limit integer check (daily_request_limit is null or daily_request_limit between 0 and 100000),
  monthly_request_limit integer check (monthly_request_limit is null or monthly_request_limit between 0 and 100000),
  daily_token_limit bigint check (daily_token_limit is null or daily_token_limit between 0 and 100000000),
  monthly_token_limit bigint check (monthly_token_limit is null or monthly_token_limit between 0 and 100000000),
  monthly_cost_limit_usd numeric(12,6) check (monthly_cost_limit_usd is null or monthly_cost_limit_usd >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  usage_reset_at timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  primary key (organization_id,user_id),
  foreign key (organization_id,user_id) references public.organization_members(organization_id,user_id) on delete restrict,
  check (ends_at is null or ends_at > starts_at)
);

create table public.system_ai_model_pricing (
  pricing_id uuid primary key default gen_random_uuid(),
  model text not null check (char_length(model) between 1 and 120),
  input_cost_per_million numeric(12,6) not null check (input_cost_per_million >= 0),
  output_cost_per_million numeric(12,6) not null check (output_cost_per_million >= 0),
  effective_from timestamptz not null default now(),
  effective_until timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  check (effective_until is null or effective_until > effective_from)
);
create unique index system_ai_model_pricing_active_idx on public.system_ai_model_pricing(model) where effective_until is null;
create table public.system_ai_platform_budget (
  singleton boolean primary key default true check (singleton),
  monthly_budget_usd numeric(12,6) check (monthly_budget_usd is null or monthly_budget_usd >= 0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict
);
alter table public.ai_usage_reservations
  add column reserved_cost_usd numeric(12,6) not null default 0 check (reserved_cost_usd >= 0);

create table public.system_admin_packages (
  package_id uuid primary key default gen_random_uuid(),
  package_key text unique not null check (package_key ~ '^[a-z][a-z0-9_-]{1,63}$'),
  name text not null check (char_length(name) between 1 and 120),
  feature_keys text[] not null default '{}',
  daily_request_limit integer check (daily_request_limit is null or daily_request_limit between 0 and 100000),
  monthly_request_limit integer check (monthly_request_limit is null or monthly_request_limit between 0 and 100000),
  daily_token_limit bigint check (daily_token_limit is null or daily_token_limit between 0 and 100000000),
  monthly_token_limit bigint check (monthly_token_limit is null or monthly_token_limit between 0 and 100000000),
  monthly_cost_limit_usd numeric(12,6) check (monthly_cost_limit_usd is null or monthly_cost_limit_usd >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid not null references auth.users(id) on delete restrict
);
create table public.system_admin_package_assignments (
  assignment_id uuid primary key default gen_random_uuid(),
  package_id uuid not null references public.system_admin_packages(package_id) on delete restrict,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid,
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  payment_id uuid,
  assigned_at timestamptz not null default now(),
  assigned_by uuid not null references auth.users(id) on delete restrict,
  check (ends_at is null or ends_at > starts_at),
  foreign key (organization_id,user_id) references public.organization_members(organization_id,user_id) on delete restrict
);
create index system_admin_package_assignments_active_idx on public.system_admin_package_assignments(organization_id,starts_at,ends_at);
create table public.system_admin_payments (
  payment_id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid references auth.users(id) on delete restrict,
  package_id uuid references public.system_admin_packages(package_id) on delete restrict,
  amount numeric(12,2) not null check (amount >= 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  status text not null check (status in ('received','void','refunded')),
  reference text not null default '' check (char_length(reference) <= 200),
  paid_at timestamptz,
  starts_at timestamptz,
  ends_at timestamptz,
  recorded_at timestamptz not null default now(),
  recorded_by uuid not null references auth.users(id) on delete restrict,
  check (ends_at is null or starts_at is null or ends_at > starts_at),
  foreign key (organization_id,user_id) references public.organization_members(organization_id,user_id) on delete restrict
);
alter table public.system_admin_package_assignments add constraint system_admin_package_assignment_payment_fk
  foreign key (payment_id) references public.system_admin_payments(payment_id) on delete restrict;
create table public.system_admin_customer_notes (
  user_id uuid primary key references auth.users(id) on delete restrict,
  note text not null default '' check (char_length(note) <= 5000),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict
);

alter table public.system_feature_flags enable row level security;
alter table public.system_feature_flags force row level security;
alter table public.organization_feature_entitlements enable row level security;
alter table public.organization_feature_entitlements force row level security;
alter table public.user_feature_overrides enable row level security;
alter table public.user_feature_overrides force row level security;
alter table public.user_ai_limits enable row level security;
alter table public.user_ai_limits force row level security;
alter table public.system_ai_model_pricing enable row level security;
alter table public.system_ai_model_pricing force row level security;
alter table public.system_ai_platform_budget enable row level security;
alter table public.system_ai_platform_budget force row level security;
alter table public.system_admin_packages enable row level security;
alter table public.system_admin_packages force row level security;
alter table public.system_admin_package_assignments enable row level security;
alter table public.system_admin_package_assignments force row level security;
alter table public.system_admin_payments enable row level security;
alter table public.system_admin_payments force row level security;
alter table public.system_admin_customer_notes enable row level security;
alter table public.system_admin_customer_notes force row level security;
revoke all on public.system_feature_flags,public.organization_feature_entitlements,public.user_feature_overrides,
  public.user_ai_limits,public.system_ai_model_pricing,public.system_ai_platform_budget,public.system_admin_packages,
  public.system_admin_package_assignments,public.system_admin_payments,public.system_admin_customer_notes
from public,anon,authenticated,service_role;

alter table public.system_admin_audit drop constraint system_admin_audit_action_check;
alter table public.system_admin_audit add constraint system_admin_audit_action_check check (action in (
  'organization_access_updated','organization_ai_limits_updated','user_feature_updated','organization_feature_updated',
  'system_feature_updated','user_ai_limits_updated','package_created','package_assigned','payment_received',
  'customer_note_updated','user_banned','user_unbanned','password_reset_requested','user_deletion_requested','user_deleted',
  'platform_ai_budget_updated','model_pricing_updated','ai_usage_reset'
));

-- An Auth ban must also block existing access tokens at tenant RLS boundaries.
create or replace function asystent_private.is_org_member(target uuid)
returns boolean language sql stable security definer set search_path=pg_catalog,public,auth
as $function$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id=target and m.user_id=(select auth.uid())
  ) and not exists(select 1 from auth.users u where u.id=(select auth.uid()) and u.banned_until>now())
    and asystent_private.organization_access_is_enabled(target);
$function$;

create function public.system_admin_feature_access(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,feature text)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
declare system_enabled boolean;
declare has_user_override boolean;
declare user_enabled boolean;
declare has_org_entitlement boolean;
declare org_enabled boolean;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or actor_user_id is distinct from target_user_id
    or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode='42501';
  end if;
  select enabled into system_enabled from public.system_feature_flags where feature_key=feature;
  if not coalesce(system_enabled,false) then return false; end if;
  select true,e.enabled into has_user_override,user_enabled from public.user_feature_overrides e
    where e.organization_id=target_organization_id and e.user_id=target_user_id and e.feature_key=feature
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if coalesce(has_user_override,false) then return user_enabled; end if;
  select true,e.enabled into has_org_entitlement,org_enabled from public.organization_feature_entitlements e
    where e.organization_id=target_organization_id and e.feature_key=feature
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(has_org_entitlement,true) and coalesce(org_enabled,true);
end
$function$;

create function public.system_feature_is_enabled(feature text)
returns boolean language sql stable security definer set search_path=pg_catalog,public
as $function$
  select auth.role()='service_role' and coalesce((select enabled from public.system_feature_flags where feature_key=feature),false)
$function$;

create function public.system_admin_resolve_feature_access(target_organization_id uuid,target_user_id uuid,feature text)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
declare system_enabled boolean; declare has_user_override boolean; declare user_enabled boolean; declare has_org_entitlement boolean; declare org_enabled boolean;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id)
    or exists(select 1 from auth.users u where u.id=target_user_id and u.banned_until>now())
    or not asystent_private.organization_access_is_enabled(target_organization_id) then return false; end if;
  select enabled into system_enabled from public.system_feature_flags where feature_key=feature;
  if not coalesce(system_enabled,false) then return false; end if;
  select true,e.enabled into has_user_override,user_enabled from public.user_feature_overrides e where e.organization_id=target_organization_id and e.user_id=target_user_id and e.feature_key=feature and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if coalesce(has_user_override,false) then return user_enabled; end if;
  select true,e.enabled into has_org_entitlement,org_enabled from public.organization_feature_entitlements e where e.organization_id=target_organization_id and e.feature_key=feature and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(has_org_entitlement,true) and coalesce(org_enabled,true);
end
$function$;

create function public.set_system_admin_feature_entitlement(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,feature text,new_enabled boolean,new_starts_at timestamptz,new_ends_at timestamptz,new_note text)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb; declare new_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if not exists(select 1 from public.system_feature_flags where feature_key=feature) or new_enabled is null or new_starts_at is null or char_length(coalesce(new_note,''))>1000 or (new_ends_at is not null and new_ends_at<=new_starts_at) then raise exception 'Invalid feature entitlement' using errcode='22023'; end if;
  if not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  if target_user_id is null then
    select to_jsonb(e) into old_state from public.organization_feature_entitlements e where e.organization_id=target_organization_id and e.feature_key=feature;
    insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,note,updated_at,updated_by)
    values(target_organization_id,feature,new_enabled,new_starts_at,new_ends_at,coalesce(new_note,''),now(),actor_user_id)
    on conflict(organization_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,note=excluded.note,updated_at=now(),updated_by=actor_user_id;
  else
    if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id) then raise exception 'User is not a member of organization' using errcode='22023'; end if;
    select to_jsonb(e) into old_state from public.user_feature_overrides e where e.organization_id=target_organization_id and e.user_id=target_user_id and e.feature_key=feature;
    insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,note,updated_at,updated_by)
    values(target_organization_id,target_user_id,feature,new_enabled,new_starts_at,new_ends_at,coalesce(new_note,''),now(),actor_user_id)
    on conflict(organization_id,user_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,note=excluded.note,updated_at=now(),updated_by=actor_user_id;
  end if;
  new_state:=jsonb_build_object('organizationId',target_organization_id,'userId',target_user_id,'feature',feature,'enabled',new_enabled,'startsAt',new_starts_at,'endsAt',new_ends_at,'note',coalesce(new_note,''));
  insert into public.system_admin_audit(actor_user_id,organization_id,action,before_state,after_state)
  values(actor_user_id,target_organization_id,case when target_user_id is null then 'organization_feature_updated' else 'user_feature_updated' end,coalesce(old_state,'{}'::jsonb),new_state);
end
$function$;

create function public.get_system_admin_users(actor_user_id uuid,search_term text default '',row_limit integer default 100,row_offset integer default 0)
returns table(user_id uuid,email text,created_at timestamptz,last_sign_in_at timestamptz,is_blocked boolean,organizations jsonb)
language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if row_limit not between 1 and 200 or row_offset<0 or length(coalesce(search_term,''))>200 then raise exception 'Invalid page parameters' using errcode='22023'; end if;
  return query select u.id,u.email::text,u.created_at,u.last_sign_in_at,coalesce(u.banned_until>now(),false),
    coalesce((select jsonb_agg(jsonb_build_object('organizationId',o.id,'name',o.name,'role',m.role) order by o.name) from public.organization_members m join public.organizations o on o.id=m.organization_id where m.user_id=u.id),'[]'::jsonb)
  from auth.users u where coalesce(search_term,'')='' or u.email ilike '%'||replace(replace(search_term,'%','\%'),'_','\_')||'%'
  order by u.created_at desc,u.id limit row_limit offset row_offset;
end
$function$;

create function public.get_system_admin_customer(actor_user_id uuid,target_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if not exists(select 1 from auth.users u where u.id=target_user_id) then raise exception 'User not found' using errcode='P0002'; end if;
  return jsonb_build_object(
    'user',(select jsonb_build_object('id',u.id,'email',u.email,'createdAt',u.created_at,'lastSignInAt',u.last_sign_in_at,'blocked',coalesce(u.banned_until>now(),false)) from auth.users u where u.id=target_user_id),
    'organizations',(select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'name',o.name,'role',m.role,'createdAt',o.created_at) order by o.created_at desc),'[]'::jsonb) from public.organization_members m join public.organizations o on o.id=m.organization_id where m.user_id=target_user_id),
    'usage',(select jsonb_build_object('requests30d',count(*),'tokens30d',coalesce(sum(input_tokens::bigint+output_tokens::bigint),0),'knownCost30dUsd',coalesce(sum(estimated_cost_usd),0),'unknownCostEvents30d',count(*) filter(where estimated_cost_usd is null),'lastActivityAt',max(created_at)) from public.ai_usage where user_id=target_user_id and created_at>=now()-interval '30 days'),
    'usageHistory',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'operation',operation,'model',model,'inputTokens',input_tokens,'outputTokens',output_tokens,'estimatedCostUsd',estimated_cost_usd,'status',status,'createdAt',created_at) order by created_at desc),'[]'::jsonb) from (select * from public.ai_usage where user_id=target_user_id order by created_at desc limit 100) recent_usage),
    'auditHistory',(select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'organizationId',a.organization_id,'action',a.action,'before',a.before_state,'after',a.after_state,'createdAt',a.created_at) order by a.created_at desc),'[]'::jsonb) from (select * from public.system_admin_audit a where a.after_state->>'userId'=target_user_id::text or a.before_state->>'userId'=target_user_id::text or a.organization_id in(select organization_id from public.organization_members where user_id=target_user_id) order by a.created_at desc limit 100) a),
    'limits',(select coalesce(jsonb_agg(jsonb_build_object('organizationId',o.id,'organizationName',o.name,'organization',to_jsonb(ol),'user',to_jsonb(ul)) order by o.name),'[]'::jsonb) from public.organization_members m join public.organizations o on o.id=m.organization_id left join public.organization_ai_limits ol on ol.organization_id=o.id left join public.user_ai_limits ul on ul.organization_id=o.id and ul.user_id=target_user_id where m.user_id=target_user_id),
    'features',jsonb_build_object('organization',(select coalesce(jsonb_agg(to_jsonb(e) order by e.feature_key),'[]'::jsonb) from public.organization_feature_entitlements e join public.organization_members m on m.organization_id=e.organization_id where m.user_id=target_user_id),'user',(select coalesce(jsonb_agg(to_jsonb(e) order by e.feature_key),'[]'::jsonb) from public.user_feature_overrides e where e.user_id=target_user_id)),
    'packages',(select coalesce(jsonb_agg(jsonb_build_object('package',p.name,'organizationId',a.organization_id,'startsAt',a.starts_at,'endsAt',a.ends_at,'paymentId',a.payment_id) order by a.assigned_at desc),'[]'::jsonb) from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id where a.user_id=target_user_id or (a.user_id is null and exists(select 1 from public.organization_members m where m.user_id=target_user_id and m.organization_id=a.organization_id))),
    'payments',(select coalesce(jsonb_agg(jsonb_build_object('id',p.payment_id,'organizationId',p.organization_id,'amount',p.amount,'currency',p.currency,'status',p.status,'reference',p.reference,'paidAt',p.paid_at,'packageId',p.package_id,'startsAt',p.starts_at,'endsAt',p.ends_at) order by p.recorded_at desc),'[]'::jsonb) from public.system_admin_payments p where p.user_id=target_user_id or p.organization_id in(select organization_id from public.organization_members where user_id=target_user_id)),
    'note',(select note from public.system_admin_customer_notes where user_id=target_user_id)
  );
end
$function$;

create function public.set_system_admin_customer_note(actor_user_id uuid,target_user_id uuid,new_note text)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_note text;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if not exists(select 1 from auth.users u where u.id=target_user_id) or char_length(coalesce(new_note,''))>5000 then raise exception 'Invalid customer note' using errcode='22023'; end if;
  select note into old_note from public.system_admin_customer_notes where user_id=target_user_id;
  insert into public.system_admin_customer_notes(user_id,note,updated_at,updated_by) values(target_user_id,coalesce(new_note,''),now(),actor_user_id)
    on conflict(user_id) do update set note=excluded.note,updated_at=now(),updated_by=actor_user_id;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
    values(actor_user_id,'customer_note_updated',jsonb_build_object('userId',target_user_id,'note',coalesce(old_note,'')),jsonb_build_object('userId',target_user_id,'note',coalesce(new_note,'')));
end
$function$;

create function public.set_system_admin_customer_ai_limits(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,new_daily_requests integer,new_monthly_requests integer,new_daily_tokens bigint,new_monthly_tokens bigint,new_monthly_cost numeric,new_starts_at timestamptz,new_ends_at timestamptz)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb; declare new_state jsonb; declare budget numeric;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if (new_daily_requests is not null and new_daily_requests not between 0 and 100000) or (new_monthly_requests is not null and new_monthly_requests not between 0 and 100000)
    or (new_daily_tokens is not null and new_daily_tokens not between 0 and 100000000) or (new_monthly_tokens is not null and new_monthly_tokens not between 0 and 100000000)
    or (new_monthly_cost is not null and new_monthly_cost<0) or new_starts_at is null or (new_ends_at is not null and new_ends_at<=new_starts_at) then raise exception 'Invalid AI limits' using errcode='22023'; end if;
  if new_daily_requests is not null or new_monthly_requests is not null or new_daily_tokens is not null or new_monthly_tokens is not null or new_monthly_cost is not null then
    select monthly_budget_usd into budget from public.system_ai_platform_budget where singleton=true;
    if budget is null or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then raise exception 'Configure a platform AI budget and current model pricing before setting customer AI limits' using errcode='22023'; end if;
  end if;
  if not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  if new_monthly_cost is not null then
    select monthly_budget_usd into budget from public.system_ai_platform_budget where singleton=true;
    if budget is null or new_monthly_cost>budget or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then raise exception 'Configure platform AI budget and model pricing before setting cost limit' using errcode='22023'; end if;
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

create function public.set_system_feature_flag(actor_user_id uuid,feature text,new_enabled boolean)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb; declare new_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  select jsonb_build_object('enabled',enabled) into old_state from public.system_feature_flags where feature_key=feature;
  if old_state is null or new_enabled is null then raise exception 'Unknown feature flag' using errcode='22023'; end if;
  update public.system_feature_flags set enabled=new_enabled,updated_at=now(),updated_by=actor_user_id where feature_key=feature;
  new_state:=jsonb_build_object('feature',feature,'enabled',new_enabled);
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state) values(actor_user_id,'system_feature_updated',old_state,new_state);
end
$function$;

create function public.set_system_ai_platform_budget(actor_user_id uuid,new_monthly_budget numeric)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if new_monthly_budget is not null and new_monthly_budget<0 then raise exception 'Invalid platform budget' using errcode='22023'; end if;
  if new_monthly_budget is not null and (not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now()))
    or exists(select 1 from public.ai_usage u where u.created_at>=date_trunc('month',now()) and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null)) then
    raise exception 'Active model pricing and known current-month AI usage costs are required before setting a platform budget' using errcode='22023';
  end if;
  if new_monthly_budget is not null and (
    exists(select 1 from public.organization_ai_limits l where l.monthly_cost_limit_usd>new_monthly_budget)
    or exists(select 1 from public.user_ai_limits l where l.monthly_cost_limit_usd>new_monthly_budget)
    or exists(select 1 from public.system_admin_packages p where p.active and p.monthly_cost_limit_usd>new_monthly_budget)
  ) then raise exception 'Platform budget cannot be lower than an active customer or package cost limit' using errcode='22023'; end if;
  select jsonb_build_object('monthlyBudgetUsd',monthly_budget_usd) into old_state from public.system_ai_platform_budget where singleton=true;
  insert into public.system_ai_platform_budget(singleton,monthly_budget_usd,updated_at,updated_by) values(true,new_monthly_budget,now(),actor_user_id)
    on conflict(singleton) do update set monthly_budget_usd=excluded.monthly_budget_usd,updated_at=now(),updated_by=actor_user_id;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
    values(actor_user_id,'platform_ai_budget_updated',coalesce(old_state,'{}'::jsonb),jsonb_build_object('monthlyBudgetUsd',new_monthly_budget));
end
$function$;

create function public.set_system_ai_model_price(actor_user_id uuid,target_model text,new_input_price numeric,new_output_price numeric)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb; declare new_effective_at timestamptz:=clock_timestamp();
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if target_model is null or char_length(target_model) not between 1 and 120 or new_input_price is null or new_output_price is null or new_input_price<0 or new_output_price<0 then raise exception 'Invalid model pricing' using errcode='22023'; end if;
  select jsonb_build_object('inputCostPerMillion',input_cost_per_million,'outputCostPerMillion',output_cost_per_million) into old_state from public.system_ai_model_pricing where model=target_model and effective_until is null;
  update public.system_ai_model_pricing set effective_until=greatest(new_effective_at,effective_from+interval '1 microsecond'),updated_at=now(),updated_by=actor_user_id where model=target_model and effective_until is null;
  insert into public.system_ai_model_pricing(model,input_cost_per_million,output_cost_per_million,effective_from,effective_until,updated_at,updated_by)
    values(target_model,new_input_price,new_output_price,new_effective_at,null,now(),actor_user_id);
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
    values(actor_user_id,'model_pricing_updated',coalesce(old_state,'{}'::jsonb),jsonb_build_object('model',target_model,'inputCostPerMillion',new_input_price,'outputCostPerMillion',new_output_price));
end
$function$;

create function public.get_system_admin_control_data(actor_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  return jsonb_build_object(
    'features',(select coalesce(jsonb_agg(jsonb_build_object('key',feature_key,'enabled',enabled,'description',description) order by feature_key),'[]'::jsonb) from public.system_feature_flags),
    'packages',(select coalesce(jsonb_agg(jsonb_build_object('id',package_id,'key',package_key,'name',name,'features',feature_keys,'dailyRequests',daily_request_limit,'monthlyRequests',monthly_request_limit,'dailyTokens',daily_token_limit,'monthlyTokens',monthly_token_limit,'monthlyCostUsd',monthly_cost_limit_usd,'active',active) order by name),'[]'::jsonb) from public.system_admin_packages),
    'platformBudget',(select monthly_budget_usd from public.system_ai_platform_budget where singleton=true),
    'modelPrices',(select coalesce(jsonb_agg(jsonb_build_object('model',model,'inputCostPerMillion',input_cost_per_million,'outputCostPerMillion',output_cost_per_million) order by model),'[]'::jsonb) from public.system_ai_model_pricing where effective_from<=now() and (effective_until is null or effective_until>now()))
  );
end
$function$;

create function public.get_system_admin_metrics(actor_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  return jsonb_build_object(
    'users',(select count(*) from auth.users),
    'blockedUsers',(select count(*) from auth.users where banned_until>now()),
    'organizations',(select count(*) from public.organizations),
    'aiCalls30d',(select count(*) from public.ai_usage where created_at>=now()-interval '30 days'),
    'recentUsers',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'email',email,'createdAt',created_at) order by created_at desc),'[]'::jsonb) from (select id,email,created_at from auth.users order by created_at desc limit 8) recent)
  );
end
$function$;

create function public.get_system_admin_organization_details(actor_user_id uuid)
returns table(organization_id uuid,created_at timestamptz,owner_email text)
language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  return query select o.id,o.created_at,(select u.email::text from public.organization_members m join auth.users u on u.id=m.user_id where m.organization_id=o.id and m.role='owner' order by m.created_at limit 1)
    from public.organizations o order by o.created_at desc;
end
$function$;

create function public.get_system_admin_ai_limits_full(actor_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'organization_id',o.id,'daily_request_limit',l.daily_request_limit,'monthly_request_limit',l.monthly_request_limit,'daily_token_limit',l.daily_token_limit,'monthly_token_limit',l.monthly_token_limit,'monthly_cost_limit_usd',l.monthly_cost_limit_usd,
    'requests_used',(select count(*) from public.ai_usage u where u.organization_id=o.id and u.created_at>=greatest(date_trunc('month',now()),coalesce(l.usage_reset_at,'-infinity'::timestamptz))),
    'tokens_used',(select coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0) from public.ai_usage u where u.organization_id=o.id and u.created_at>=greatest(date_trunc('month',now()),coalesce(l.usage_reset_at,'-infinity'::timestamptz)))
  ) order by o.name) from public.organizations o left join public.organization_ai_limits l on l.organization_id=o.id),'[]'::jsonb);
end
$function$;

create function public.record_system_admin_user_action(actor_user_id uuid,target_user_id uuid,action_name text,before_data jsonb,after_data jsonb)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if action_name not in ('user_banned','user_unbanned','password_reset_requested','user_deletion_requested','user_deleted') or target_user_id is null then raise exception 'Invalid admin action' using errcode='22023'; end if;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
    values(actor_user_id,action_name,coalesce(before_data,'{}'::jsonb)||jsonb_build_object('userId',target_user_id),coalesce(after_data,'{}'::jsonb)||jsonb_build_object('userId',target_user_id));
end
$function$;

create function public.check_system_admin_user_deletion(actor_user_id uuid,target_user_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
declare reference_row record; declare has_reference boolean;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if target_user_id=actor_user_id or not exists(select 1 from auth.users u where u.id=target_user_id) or exists(select 1 from public.system_admins a where a.user_id=target_user_id) then return false; end if;
  -- Fail closed for every current or future public FK into auth.users, preserving
  -- organization history, billing data and audit evidence before Auth deletion.
  for reference_row in
    select child.oid::regclass as relation,child_column.attname as column_name
    from pg_constraint fk
    join pg_class child on child.oid=fk.conrelid
    join pg_namespace child_schema on child_schema.oid=child.relnamespace
    join lateral unnest(fk.conkey) with ordinality key_column(attnum,position) on true
    join pg_attribute child_column on child_column.attrelid=child.oid and child_column.attnum=key_column.attnum
    where fk.contype='f' and fk.confrelid='auth.users'::regclass and child_schema.nspname='public'
  loop
    execute format('select exists(select 1 from %s where %I=$1)',reference_row.relation,reference_row.column_name) into has_reference using target_user_id;
    if has_reference then return false; end if;
  end loop;
  return true;
end
$function$;

create function public.create_system_admin_package(actor_user_id uuid,package_key text,package_name text,feature_keys text[],daily_requests integer,monthly_requests integer,daily_tokens bigint,monthly_tokens bigint,monthly_cost numeric)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_package_id uuid;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if package_key !~ '^[a-z][a-z0-9_-]{1,63}$' or char_length(package_name) not between 1 and 120 or exists(select 1 from unnest(coalesce(feature_keys,'{}')) f where not exists(select 1 from public.system_feature_flags sf where sf.feature_key=f)) then raise exception 'Invalid package' using errcode='22023'; end if;
  if daily_requests is not null or monthly_requests is not null or daily_tokens is not null or monthly_tokens is not null or monthly_cost is not null then
    if not exists(select 1 from public.system_ai_platform_budget b where b.singleton=true and b.monthly_budget_usd is not null and (monthly_cost is null or b.monthly_budget_usd>=monthly_cost))
      or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then raise exception 'Set a sufficient platform AI budget and current model pricing first' using errcode='22023'; end if;
  end if;
  insert into public.system_admin_packages(package_key,name,feature_keys,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,created_by)
  values(package_key,package_name,coalesce(feature_keys,'{}'),daily_requests,monthly_requests,daily_tokens,monthly_tokens,monthly_cost,actor_user_id) returning package_id into new_package_id;
  insert into public.system_admin_audit(actor_user_id,action,after_state) values(actor_user_id,'package_created',jsonb_build_object('packageId',new_package_id,'key',package_key,'name',package_name));
  return new_package_id;
end
$function$;

create function public.record_system_admin_payment(actor_user_id uuid,target_organization_id uuid,target_user_id uuid,target_package_id uuid,payment_amount numeric,payment_currency text,payment_reference text,payment_starts_at timestamptz,payment_ends_at timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_payment_id uuid; declare pkg public.system_admin_packages%rowtype; declare feature text;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if payment_amount is null or payment_amount<0 or payment_currency !~ '^[A-Z]{3}$' or payment_starts_at is null or (payment_ends_at is not null and payment_ends_at<=payment_starts_at) then raise exception 'Invalid payment' using errcode='22023'; end if;
  if target_user_id is not null and not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id) then raise exception 'User is not a member of organization' using errcode='22023'; end if;
  select * into pkg from public.system_admin_packages where package_id=target_package_id and active;
  if not found then raise exception 'Active package not found' using errcode='P0002'; end if;
  if pkg.daily_request_limit is not null or pkg.monthly_request_limit is not null or pkg.daily_token_limit is not null or pkg.monthly_token_limit is not null or pkg.monthly_cost_limit_usd is not null then
    if not exists(select 1 from public.system_ai_platform_budget b where b.singleton=true and b.monthly_budget_usd is not null and (pkg.monthly_cost_limit_usd is null or b.monthly_budget_usd>=pkg.monthly_cost_limit_usd))
      or not exists(select 1 from public.system_ai_model_pricing p where p.effective_from<=now() and (p.effective_until is null or p.effective_until>now())) then raise exception 'Platform budget or model pricing does not cover this package' using errcode='22023'; end if;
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

create function public.reset_system_admin_ai_usage(actor_user_id uuid,target_organization_id uuid,target_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_reset timestamptz;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  if target_user_id is null then
    select usage_reset_at into old_reset from public.organization_ai_limits where organization_id=target_organization_id for update;
    insert into public.organization_ai_limits(organization_id,usage_reset_at,updated_at,updated_by) values(target_organization_id,now(),now(),actor_user_id)
      on conflict(organization_id) do update set usage_reset_at=now(),updated_at=now(),updated_by=actor_user_id;
  else
    if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id) then raise exception 'User is not a member of organization' using errcode='22023'; end if;
    select usage_reset_at into old_reset from public.user_ai_limits where organization_id=target_organization_id and user_id=target_user_id for update;
    insert into public.user_ai_limits(organization_id,user_id,starts_at,usage_reset_at,updated_at,updated_by) values(target_organization_id,target_user_id,now(),now(),now(),actor_user_id)
      on conflict(organization_id,user_id) do update set usage_reset_at=now(),updated_at=now(),updated_by=actor_user_id;
  end if;
  insert into public.system_admin_audit(actor_user_id,organization_id,action,before_state,after_state)
    values(actor_user_id,target_organization_id,'ai_usage_reset',jsonb_build_object('userId',target_user_id,'usageResetAt',old_reset),jsonb_build_object('userId',target_user_id,'usageResetAt',now()));
end
$function$;

create function public.reserve_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer,target_model text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare actor_role text; declare org_request_limit integer; declare org_token_limit bigint; declare org_daily_request_limit integer; declare org_daily_token_limit bigint; declare org_cost_limit numeric;
declare user_request_limit integer; declare user_token_limit bigint; declare user_daily_request_limit integer; declare user_daily_token_limit bigint; declare user_cost_limit numeric;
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
  if org_cost_limit is not null or user_cost_limit is not null or exists(select 1 from public.system_ai_platform_budget where singleton=true and monthly_budget_usd is not null) then
    if exists(select 1 from public.system_ai_platform_budget b where b.singleton=true and b.monthly_budget_usd is not null and exists(select 1 from public.ai_usage u where u.created_at>=month_start and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null))
      or org_cost_limit is not null and exists(select 1 from public.ai_usage u where u.organization_id=target_organization_id and u.created_at>=org_usage_start and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null)
      or user_cost_limit is not null and exists(select 1 from public.ai_usage u where u.organization_id=target_organization_id and u.user_id=actor_user_id and u.created_at>=user_usage_start and u.input_tokens+u.output_tokens>0 and u.estimated_cost_usd is null) then raise exception 'Historical AI cost is unknown; cost limit cannot be enforced safely' using errcode='54000'; end if;
    select greatest(input_cost_per_million,output_cost_per_million)/1000000 into price_per_token from public.system_ai_model_pricing where model=target_model and effective_from<=now() and (effective_until is null or effective_until>now());
    if price_per_token is null then raise exception 'AI model pricing is required to enforce cost budget' using errcode='54000'; end if;
    -- Reserve against the maximum bounded AI request accepted by this RPC, not
    -- the caller's estimated input size. This is deliberately conservative so
    -- concurrent provider calls cannot exceed a configured cost budget.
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

create or replace function public.reserve_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer)
returns uuid language sql security definer set search_path=pg_catalog,public
as $function$ select public.reserve_ai_usage(actor_user_id,target_organization_id,reserved_tokens,null::text); $function$;

create function public.calculate_ai_usage_cost()
returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare price public.system_ai_model_pricing%rowtype;
begin
  if new.estimated_cost_usd is null and new.input_tokens+new.output_tokens>0 then
    select * into price from public.system_ai_model_pricing p where p.model=new.model and p.effective_from<=coalesce(new.created_at,now()) and (p.effective_until is null or p.effective_until>coalesce(new.created_at,now())) order by p.effective_from desc limit 1;
    if found then new.estimated_cost_usd:=ceil((new.input_tokens*price.input_cost_per_million+new.output_tokens*price.output_cost_per_million)/1000000*1000000)/1000000; end if;
  end if;
  return new;
end
$function$;
create trigger ai_usage_calculate_cost before insert on public.ai_usage for each row execute function public.calculate_ai_usage_cost();
revoke all on function public.calculate_ai_usage_cost() from public,anon,authenticated,service_role;

revoke all on function public.system_admin_feature_access(uuid,uuid,uuid,text) from public,anon,service_role;
grant execute on function public.system_admin_feature_access(uuid,uuid,uuid,text) to authenticated;
revoke all on function public.system_feature_is_enabled(text) from public,anon,authenticated;
grant execute on function public.system_feature_is_enabled(text) to service_role;
revoke all on function public.system_admin_resolve_feature_access(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.system_admin_resolve_feature_access(uuid,uuid,text) to service_role;
revoke all on function public.set_system_admin_feature_entitlement(uuid,uuid,uuid,text,boolean,timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function public.set_system_admin_feature_entitlement(uuid,uuid,uuid,text,boolean,timestamptz,timestamptz,text) to service_role;
revoke all on function public.get_system_admin_users(uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.get_system_admin_users(uuid,text,integer,integer) to service_role;
revoke all on function public.get_system_admin_customer(uuid,uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_customer(uuid,uuid) to service_role;
revoke all on function public.set_system_admin_customer_note(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.set_system_admin_customer_note(uuid,uuid,text) to service_role;
revoke all on function public.set_system_admin_customer_ai_limits(uuid,uuid,uuid,integer,integer,bigint,bigint,numeric,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.set_system_admin_customer_ai_limits(uuid,uuid,uuid,integer,integer,bigint,bigint,numeric,timestamptz,timestamptz) to service_role;
revoke all on function public.set_system_feature_flag(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.set_system_feature_flag(uuid,text,boolean) to service_role;
revoke all on function public.set_system_ai_platform_budget(uuid,numeric) from public,anon,authenticated;
grant execute on function public.set_system_ai_platform_budget(uuid,numeric) to service_role;
revoke all on function public.set_system_ai_model_price(uuid,text,numeric,numeric) from public,anon,authenticated;
grant execute on function public.set_system_ai_model_price(uuid,text,numeric,numeric) to service_role;
revoke all on function public.get_system_admin_control_data(uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_control_data(uuid) to service_role;
revoke all on function public.get_system_admin_metrics(uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_metrics(uuid) to service_role;
revoke all on function public.get_system_admin_organization_details(uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_organization_details(uuid) to service_role;
revoke all on function public.get_system_admin_ai_limits_full(uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_ai_limits_full(uuid) to service_role;
revoke all on function public.record_system_admin_user_action(uuid,uuid,text,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.record_system_admin_user_action(uuid,uuid,text,jsonb,jsonb) to service_role;
revoke all on function public.reset_system_admin_ai_usage(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.reset_system_admin_ai_usage(uuid,uuid,uuid) to service_role;
revoke all on function public.check_system_admin_user_deletion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.check_system_admin_user_deletion(uuid,uuid) to service_role;
revoke all on function public.create_system_admin_package(uuid,text,text,text[],integer,integer,bigint,bigint,numeric) from public,anon,authenticated;
grant execute on function public.create_system_admin_package(uuid,text,text,text[],integer,integer,bigint,bigint,numeric) to service_role;
revoke all on function public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.record_system_admin_payment(uuid,uuid,uuid,uuid,numeric,text,text,timestamptz,timestamptz) to service_role;
revoke all on function public.reserve_ai_usage(uuid,uuid,integer) from public,anon,service_role;
revoke all on function public.reserve_ai_usage(uuid,uuid,integer,text) from public,anon,service_role;
grant execute on function public.reserve_ai_usage(uuid,uuid,integer) to authenticated;
grant execute on function public.reserve_ai_usage(uuid,uuid,integer,text) to authenticated;
notify pgrst,'reload schema';
