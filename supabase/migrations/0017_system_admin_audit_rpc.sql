do $preflight$
begin
  if to_regclass('public.system_admins') is null
    or to_regclass('public.system_admin_audit') is null
    or to_regprocedure('public.get_system_admin_overview(uuid)') is null then
    raise exception '0017 requires system admin objects from migration 0016';
  end if;
  if to_regprocedure('public.get_system_admin_audit(uuid,integer)') is not null then
    raise exception 'System admin audit RPC already exists; reconcile before applying 0017';
  end if;
end
$preflight$;

create function public.get_system_admin_audit(actor_user_id uuid, row_limit integer default 100)
returns table (
  audit_id bigint,
  actor uuid,
  organization uuid,
  action_name text,
  before_value jsonb,
  after_value jsonb,
  happened_at timestamptz
)
language plpgsql stable security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists (
    select 1 from public.system_admins a where a.user_id = actor_user_id
  ) then raise exception 'System administrator required' using errcode = '42501'; end if;
  if row_limit not between 1 and 500 then raise exception 'Invalid audit limit' using errcode = '22023'; end if;
  return query
  select a.id, a.actor_user_id, a.organization_id, a.action,
    a.before_state, a.after_state, a.created_at
  from public.system_admin_audit a
  order by a.created_at desc, a.id desc
  limit row_limit;
end
$function$;
revoke all on function public.get_system_admin_audit(uuid,integer) from public, anon, authenticated;
grant execute on function public.get_system_admin_audit(uuid,integer) to service_role;
comment on function public.get_system_admin_audit(uuid,integer) is 'Returns immutable access-change audit records only to a provisioned system administrator.';
notify pgrst, 'reload schema';
