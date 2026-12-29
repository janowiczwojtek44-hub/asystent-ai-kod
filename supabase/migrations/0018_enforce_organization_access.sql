do $preflight$
begin
  if to_regclass('public.organization_access') is null
    or to_regprocedure('public.check_organization_access(uuid)') is null
    or to_regprocedure('asystent_private.is_org_member(uuid)') is null then
    raise exception '0018 requires organization access and tenant foundations';
  end if;
end
$preflight$;

create function asystent_private.organization_access_is_enabled(target_organization_id uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public
as $function$
  select coalesce((
    select a.enabled and (a.valid_until is null or a.valid_until > now())
    from public.organization_access a where a.organization_id = target_organization_id
  ), true);
$function$;
revoke all on function asystent_private.organization_access_is_enabled(uuid) from public, anon, authenticated, service_role;
grant execute on function asystent_private.organization_access_is_enabled(uuid) to authenticated;

create or replace function asystent_private.is_org_member(target uuid)
returns boolean language sql stable security definer set search_path = pg_catalog, public
as $function$
  select exists (
    select 1 from public.organization_members m
    where m.organization_id = target and m.user_id = (select auth.uid())
  ) and asystent_private.organization_access_is_enabled(target);
$function$;
revoke all on function asystent_private.is_org_member(uuid) from public, anon, authenticated, service_role;
grant execute on function asystent_private.is_org_member(uuid) to authenticated;

do $policies$
declare table_name text;
declare tenant_column text;
begin
  for table_name, tenant_column in
    select * from (values
      ('organizations','id'),
      ('business_profiles','organization_id'),
      ('business_hours','organization_id'),
      ('organization_integrations','organization_id'),
      ('organization_meta_pages','organization_id'),
      ('organization_social_settings','organization_id'),
      ('social_posts','organization_id'),
      ('social_post_versions','organization_id'),
      ('social_media_assets','organization_id'),
      ('social_post_media','organization_id'),
      ('social_publications','organization_id'),
      ('ai_usage','organization_id'),
      ('social_schedule_jobs','organization_id')
    ) as tenant_tables(table_name, tenant_column)
  loop
    if to_regclass(format('public.%I', table_name)) is not null then
      if exists (select 1 from pg_policies where schemaname = 'public' and tablename = table_name and policyname = 'organization_access_entitlement_guard') then
        raise exception 'Entitlement guard policy already exists on public.%', table_name;
      end if;
      execute format(
        'create policy organization_access_entitlement_guard on public.%I as restrictive for all to authenticated using (asystent_private.organization_access_is_enabled(%I)) with check (asystent_private.organization_access_is_enabled(%I))',
        table_name, tenant_column, tenant_column
      );
    end if;
  end loop;
end
$policies$;

notify pgrst, 'reload schema';
