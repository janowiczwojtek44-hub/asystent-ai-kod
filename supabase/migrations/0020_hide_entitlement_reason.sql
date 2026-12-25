-- Do not expose internal administrator notes to tenant members through the
-- access-check RPC. Members need only a generic denied/allowed result.
do $preflight$
begin
  if to_regprocedure('public.check_organization_access(uuid)') is null
    or to_regclass('public.organization_access') is null then
    raise exception '0020 requires system-admin entitlement migration 0016';
  end if;
end
$preflight$;

create or replace function public.check_organization_access(target_organization_id uuid)
returns table (allowed boolean, reason text, valid_until timestamptz)
language plpgsql stable security definer set search_path = pg_catalog, public
as $function$
declare is_allowed boolean;
declare expiry timestamptz;
begin
  if auth.uid() is null or not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = auth.uid()
  ) then
    return query select false, 'Organization membership required'::text, null::timestamptz;
    return;
  end if;
  select coalesce(a.enabled, true) and (a.valid_until is null or a.valid_until > now()), a.valid_until
  into is_allowed, expiry
  from (select 1) singleton
  left join public.organization_access a on a.organization_id = target_organization_id;
  return query select is_allowed,
    case when is_allowed then ''::text else 'Organization access disabled or expired'::text end,
    expiry;
end
$function$;

revoke all on function public.check_organization_access(uuid) from public, anon, service_role;
grant execute on function public.check_organization_access(uuid) to authenticated;
notify pgrst, 'reload schema';
