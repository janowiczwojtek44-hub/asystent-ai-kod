-- Server-enforced maintenance mode and privacy-safe application error ledger.
do $preflight$
begin
  if to_regclass('public.system_feature_flags') is null
    or to_regclass('public.system_admins') is null
    or to_regclass('public.organizations') is null
    or to_regprocedure('public.is_system_admin(uuid)') is null then
    raise exception '0031 requires system administration migration 0030';
  end if;
  if to_regclass('public.system_error_logs') is not null
    or exists(select 1 from public.system_feature_flags where feature_key='maintenance_mode') then
    raise exception '0031 objects already exist; reconcile before applying';
  end if;
end
$preflight$;

insert into public.system_feature_flags(feature_key,enabled,description)
values('maintenance_mode',false,'Wstrzymuje dostęp klientów do aplikacji; administrator systemu zachowuje dostęp.');

create table public.system_error_logs (
  error_id bigint generated always as identity primary key,
  organization_id uuid references public.organizations(id) on delete set null,
  severity text not null check (severity in ('warning','error','critical')),
  category text not null check (category in ('application','auth','database','ai','integration','storage')),
  error_code text not null check (error_code ~ '^[a-z0-9_.-]{1,80}$'),
  route text not null check (route ~ '^/[A-Za-z0-9_./:-]{1,160}$'),
  occurred_at timestamptz not null default now()
);
create index system_error_logs_recent_idx on public.system_error_logs(occurred_at desc,error_id desc);
create index system_error_logs_category_recent_idx on public.system_error_logs(category,occurred_at desc,error_id desc);
create index system_error_logs_org_recent_idx on public.system_error_logs(organization_id,occurred_at desc,error_id desc);
alter table public.system_error_logs enable row level security;
alter table public.system_error_logs force row level security;
revoke all on public.system_error_logs from public,anon,authenticated,service_role;

create function public.maintenance_access_state()
returns table(maintenance_enabled boolean,is_system_admin boolean)
language sql stable security definer set search_path=pg_catalog,public
as $function$
  select coalesce((select f.enabled from public.system_feature_flags f where f.feature_key='maintenance_mode'),false),
    coalesce((select exists(select 1 from public.system_admins a where a.user_id=auth.uid())),false)
$function$;
revoke all on function public.maintenance_access_state() from public;
grant execute on function public.maintenance_access_state() to anon,authenticated;

create function public.record_application_error(target_organization_id uuid,error_severity text,error_category text,error_code text,request_route text)
returns bigint language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_error_id bigint;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if error_severity not in ('warning','error','critical') or error_category not in ('application','auth','database','ai','integration','storage')
    or error_code !~ '^[a-z0-9_.-]{1,80}$' or request_route !~ '^/[A-Za-z0-9_./:-]{1,160}$' then
    raise exception 'Invalid sanitized error record' using errcode='22023';
  end if;
  if target_organization_id is not null and not exists(select 1 from public.organizations o where o.id=target_organization_id) then raise exception 'Organization not found' using errcode='P0002'; end if;
  insert into public.system_error_logs(organization_id,severity,category,error_code,route)
    values(target_organization_id,error_severity,error_category,error_code,request_route) returning error_id into new_error_id;
  return new_error_id;
end
$function$;
revoke all on function public.record_application_error(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.record_application_error(uuid,text,text,text,text) to service_role;

create function public.get_system_admin_error_logs(actor_user_id uuid,from_time timestamptz default null,to_time timestamptz default null,category_filter text default null,row_limit integer default 100)
returns table(error_id bigint,organization_id uuid,organization_name text,severity text,category text,error_code text,route text,occurred_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if row_limit not between 1 and 200 or (from_time is not null and to_time is not null and to_time<=from_time)
    or (category_filter is not null and category_filter not in ('application','auth','database','ai','integration','storage')) then raise exception 'Invalid error log filters' using errcode='22023'; end if;
  return query select l.error_id,l.organization_id,o.name,l.severity,l.category,l.error_code,l.route,l.occurred_at
    from public.system_error_logs l left join public.organizations o on o.id=l.organization_id
    where (from_time is null or l.occurred_at>=from_time) and (to_time is null or l.occurred_at<to_time)
      and (category_filter is null or l.category=category_filter)
    order by l.occurred_at desc,l.error_id desc limit row_limit;
end
$function$;
revoke all on function public.get_system_admin_error_logs(uuid,timestamptz,timestamptz,text,integer) from public,anon,authenticated;
grant execute on function public.get_system_admin_error_logs(uuid,timestamptz,timestamptz,text,integer) to service_role;
notify pgrst,'reload schema';
