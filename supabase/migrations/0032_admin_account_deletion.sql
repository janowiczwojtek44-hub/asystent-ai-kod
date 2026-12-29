-- Allow the admin deletion preflight to ignore references that the database
-- explicitly removes or nulls, while retaining organization membership and
-- all restrictive history as blockers.
do $preflight$
begin
  if to_regprocedure('public.check_system_admin_user_deletion(uuid,uuid)') is null
    or to_regclass('public.organization_members') is null then
    raise exception '0032 requires the account deletion guard from migration 0030';
  end if;
end
$preflight$;

create or replace function public.check_system_admin_user_deletion(actor_user_id uuid,target_user_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
declare reference_row record; declare has_reference boolean;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  if target_user_id=actor_user_id or not exists(select 1 from auth.users u where u.id=target_user_id)
    or exists(select 1 from public.system_admins a where a.user_id=target_user_id) then return false; end if;

  -- Membership always blocks deletion because removing an owner membership
  -- would orphan the organization. Other CASCADE/SET NULL references are safe
  -- when the operator has already resolved organization and retention duties.
  for reference_row in
    select child.oid::regclass as relation,child_column.attname as column_name
    from pg_constraint fk
    join pg_class child on child.oid=fk.conrelid
    join pg_namespace child_schema on child_schema.oid=child.relnamespace
    join lateral unnest(fk.conkey) with ordinality key_column(attnum,position) on true
    join pg_attribute child_column on child_column.attrelid=child.oid and child_column.attnum=key_column.attnum
    where fk.contype='f' and fk.confrelid='auth.users'::regclass and child_schema.nspname='public'
      and (fk.confdeltype not in ('c','n') or (child_schema.nspname='public' and child.relname='organization_members'))
  loop
    execute format('select exists(select 1 from %s where %I=$1)',reference_row.relation,reference_row.column_name)
      into has_reference using target_user_id;
    if has_reference then return false; end if;
  end loop;
  return true;
end
$function$;

revoke all on function public.check_system_admin_user_deletion(uuid,uuid) from public,anon,authenticated;
grant execute on function public.check_system_admin_user_deletion(uuid,uuid) to service_role;
