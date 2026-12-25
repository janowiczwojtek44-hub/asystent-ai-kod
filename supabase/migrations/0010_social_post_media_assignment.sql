-- Atomically replace media links for an editable post in the caller's tenant.
do $preflight$
begin
  if to_regclass('public.social_posts') is null
     or to_regclass('public.social_media_assets') is null
     or to_regclass('public.social_post_media') is null
     or to_regprocedure('asystent_private.is_org_member(uuid)') is null then
    raise exception '0010 requires the tenant-scoped social tables from 0007';
  end if;
  if to_regprocedure('public.set_social_post_media(uuid,uuid,uuid[])') is not null then
    raise exception 'set_social_post_media already exists; inspect it before applying 0010';
  end if;
end
$preflight$;

create function public.set_social_post_media(
  target_organization_id uuid,
  target_post_id uuid,
  target_asset_ids uuid[]
)
returns void
language plpgsql
security invoker
set search_path = pg_catalog, public, pg_temp
as $function$
declare selected_count integer;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;
  if target_asset_ids is null or cardinality(target_asset_ids) > 10
     or exists (select 1 from unnest(target_asset_ids) as selected(asset_id) where asset_id is null)
     or cardinality(target_asset_ids) <> (select count(distinct asset_id) from unnest(target_asset_ids) as selected(asset_id)) then
    raise exception 'Select up to ten distinct media assets' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.social_posts p
    where p.organization_id = target_organization_id and p.id = target_post_id
      and p.status in ('draft','pending_approval')
  ) then
    raise exception 'Editable post not found' using errcode = 'P0002';
  end if;
  select count(*) into selected_count
  from public.social_media_assets a
  where a.organization_id = target_organization_id and a.id = any(target_asset_ids);
  if selected_count <> cardinality(target_asset_ids) then
    raise exception 'Every selected media asset must belong to the organization' using errcode = '42501';
  end if;

  delete from public.social_post_media
  where organization_id = target_organization_id and post_id = target_post_id;
  insert into public.social_post_media(organization_id, post_id, asset_id, position)
  select target_organization_id, target_post_id, selected.asset_id, (selected.position - 1)::smallint
  from unnest(target_asset_ids) with ordinality as selected(asset_id, position);
end;
$function$;
revoke all on function public.set_social_post_media(uuid,uuid,uuid[]) from public, anon;
grant execute on function public.set_social_post_media(uuid,uuid,uuid[]) to authenticated;
