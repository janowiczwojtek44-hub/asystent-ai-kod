-- Tenant AI quotas are reserved transactionally before provider requests.
do $preflight$
begin
  if to_regclass('public.ai_usage') is null or to_regclass('public.system_admins') is null
    or to_regclass('public.system_admin_audit') is null then
    raise exception '0024 requires AI usage and system-admin migrations';
  end if;
end
$preflight$;

create table public.organization_ai_limits (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  monthly_request_limit integer check (monthly_request_limit is null or monthly_request_limit between 0 and 100000),
  monthly_token_limit bigint check (monthly_token_limit is null or monthly_token_limit between 0 and 100000000),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create table public.ai_usage_reservations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reserved_tokens integer not null check (reserved_tokens between 0 and 50000),
  status text not null default 'pending' check (status in ('pending','finished')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  finished_at timestamptz
);
create index ai_usage_reservations_pending_idx on public.ai_usage_reservations(organization_id,created_at)
  where status='pending';
alter table public.organization_ai_limits enable row level security;
alter table public.organization_ai_limits force row level security;
alter table public.ai_usage_reservations enable row level security;
alter table public.ai_usage_reservations force row level security;
revoke all on public.organization_ai_limits,public.ai_usage_reservations from public,anon,authenticated,service_role;
alter table public.system_admin_audit drop constraint if exists system_admin_audit_action_check;
alter table public.system_admin_audit add constraint system_admin_audit_action_check
  check(action in ('organization_access_updated','organization_ai_limits_updated'));

create function public.reserve_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare actor_role text;
declare request_limit integer;
declare token_limit bigint;
declare used_requests bigint;
declare used_tokens bigint;
declare active_requests bigint;
declare active_tokens bigint;
declare reservation_id uuid;
declare month_start timestamptz := date_trunc('month',now());
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or reserved_tokens is null or reserved_tokens not between 0 and 50000
    or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode='42501';
  end if;
  select m.role into actor_role from public.organization_members m
  where m.organization_id=target_organization_id and m.user_id=actor_user_id;
  if actor_role not in ('owner','admin') then raise exception 'Owner or administrator required' using errcode='42501'; end if;
  insert into public.organization_ai_limits(organization_id) values(target_organization_id) on conflict do nothing;
  select l.monthly_request_limit,l.monthly_token_limit into request_limit,token_limit
  from public.organization_ai_limits l where l.organization_id=target_organization_id for update;
  select count(*),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0)
  into used_requests,used_tokens from public.ai_usage u
  where u.organization_id=target_organization_id and u.created_at>=month_start;
  select count(*),coalesce(sum(r.reserved_tokens),0) into active_requests,active_tokens
  from public.ai_usage_reservations r where r.organization_id=target_organization_id
    and r.status='pending' and r.expires_at>now();
  if request_limit is not null and used_requests+active_requests>=request_limit then
    raise exception 'Monthly AI request limit reached' using errcode='54000';
  end if;
  if token_limit is not null and used_tokens+active_tokens+reserved_tokens>token_limit then
    raise exception 'Monthly AI token limit reached' using errcode='54000';
  end if;
  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens)
  values(target_organization_id,actor_user_id,reserved_tokens) returning id into reservation_id;
  return reservation_id;
end
$function$;

create function public.finish_ai_usage_reservation(target_reservation_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  update public.ai_usage_reservations set status='finished',finished_at=now()
  where id=target_reservation_id and status='pending';
end
$function$;

create function public.get_system_admin_ai_limits(actor_user_id uuid)
returns table(organization_id uuid,organization_name text,monthly_request_limit integer,monthly_token_limit bigint,requests_used bigint,tokens_used bigint)
language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  return query select o.id,o.name,l.monthly_request_limit,l.monthly_token_limit,
    (select count(*)::bigint from public.ai_usage u where u.organization_id=o.id and u.created_at>=date_trunc('month',now())),
    (select coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0)::bigint from public.ai_usage u where u.organization_id=o.id and u.created_at>=date_trunc('month',now()))
  from public.organizations o left join public.organization_ai_limits l on l.organization_id=o.id order by o.name,o.id;
end
$function$;

create function public.set_system_admin_ai_limits(actor_user_id uuid,target_organization_id uuid,new_request_limit integer,new_token_limit bigint)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb;
declare new_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  if new_request_limit is not null and new_request_limit not between 0 and 100000
    or new_token_limit is not null and new_token_limit not between 0 and 100000000 then
    raise exception 'Invalid AI usage limits' using errcode='22023';
  end if;
  if not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  select jsonb_build_object('requests',l.monthly_request_limit,'tokens',l.monthly_token_limit) into old_state
  from public.organization_ai_limits l where l.organization_id=target_organization_id;
  if old_state is null then old_state:=jsonb_build_object('requests',null,'tokens',null); end if;
  insert into public.organization_ai_limits(organization_id,monthly_request_limit,monthly_token_limit,updated_at,updated_by)
  values(target_organization_id,new_request_limit,new_token_limit,now(),actor_user_id)
  on conflict(organization_id) do update set monthly_request_limit=excluded.monthly_request_limit,
    monthly_token_limit=excluded.monthly_token_limit,updated_at=now(),updated_by=actor_user_id;
  new_state:=jsonb_build_object('requests',new_request_limit,'tokens',new_token_limit);
  insert into public.system_admin_audit(actor_user_id,organization_id,action,before_state,after_state)
    values(actor_user_id,target_organization_id,'organization_ai_limits_updated',old_state,new_state);
end
$function$;

revoke all on function public.reserve_ai_usage(uuid,uuid,integer) from public,anon,service_role;
grant execute on function public.reserve_ai_usage(uuid,uuid,integer) to authenticated;
revoke all on function public.finish_ai_usage_reservation(uuid) from public,anon,authenticated;
grant execute on function public.finish_ai_usage_reservation(uuid) to service_role;
revoke all on function public.get_system_admin_ai_limits(uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_ai_limits(uuid) to service_role;
revoke all on function public.set_system_admin_ai_limits(uuid,uuid,integer,bigint) from public,anon,authenticated;
grant execute on function public.set_system_admin_ai_limits(uuid,uuid,integer,bigint) to service_role;
notify pgrst,'reload schema';
