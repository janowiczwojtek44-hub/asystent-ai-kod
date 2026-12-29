do $preflight$
begin
  if to_regclass('public.social_posts') is null or to_regclass('public.social_publications') is null
    or to_regclass('public.organization_meta_pages') is null then
    raise exception '0021 requires social and Meta migrations';
  end if;
end
$preflight$;

create function public.begin_manual_meta_publication(target_organization_id uuid, target_post_id uuid)
returns table (publication_id uuid, idempotency_key uuid, platform text, post_body text, page_id text, instagram_account_id text, media_asset_id uuid)
language plpgsql security definer set search_path = pg_catalog, public, asystent_private
as $function$
declare post_row public.social_posts%rowtype;
declare selected_page text;
declare ig_account text;
declare member_role text;
declare publication uuid;
declare request_key uuid;
declare media uuid;
declare media_count integer;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is null then raise exception 'Authenticated user required' using errcode = '42501'; end if;
  if not asystent_private.is_org_member(target_organization_id) then raise exception 'Active organization membership required' using errcode = '42501'; end if;
  select m.role into member_role from public.organization_members m where m.organization_id = target_organization_id and m.user_id = auth.uid();
  if member_role not in ('owner','admin') then raise exception 'Organization administrator required' using errcode = '42501'; end if;
  select * into post_row from public.social_posts p where p.organization_id = target_organization_id and p.id = target_post_id for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  if post_row.platform not in ('facebook','instagram') then raise exception 'This platform is not available through Meta' using errcode = '22023'; end if;
  if post_row.status not in ('draft','approved') then raise exception 'Post is not ready for manual publication' using errcode = '55000'; end if;
  if exists (select 1 from public.social_publications p where p.organization_id = target_organization_id and p.post_id = target_post_id and p.status in ('queued','publishing','published')) then
    raise exception 'Post is already queued or published' using errcode = '23505';
  end if;
  if exists (select 1 from public.social_publications p where p.organization_id = target_organization_id and p.post_id = target_post_id and p.status = 'failed' and p.error_code like 'unknown:%') then
    raise exception 'Previous publication outcome is unknown; reconcile with the provider before retrying' using errcode = '23505';
  end if;
  select i.selected_meta_page_id into selected_page from public.organization_integrations i
  where i.organization_id = target_organization_id and i.provider = 'meta' and i.connection_status = 'connected';
  if selected_page is null then raise exception 'Connect Meta and select a Page first' using errcode = 'P0002'; end if;
  select p.instagram_account_id into ig_account from public.organization_meta_pages p
  where p.organization_id = target_organization_id and p.page_id = selected_page and p.is_available
    and p.page_tasks @> array['CREATE_CONTENT']::text[];
  if not found then raise exception 'The selected Page cannot publish content' using errcode = '42501'; end if;
  select count(*)::integer, (array_agg(pm.asset_id order by pm.position))[1] into media_count, media
  from public.social_post_media pm where pm.organization_id = target_organization_id and pm.post_id = target_post_id;
  if media_count > 1 or (post_row.platform = 'instagram' and media_count <> 1) then
    raise exception 'Meta manual publication supports one JPEG image at this time' using errcode = '22023';
  end if;
  if media is not null and not exists (select 1 from public.social_media_assets a where a.organization_id = target_organization_id and a.id = media and a.mime_type = 'image/jpeg') then
    raise exception 'Meta manual publication currently requires JPEG media' using errcode = '22023';
  end if;
  if post_row.platform = 'instagram' and ig_account is null then raise exception 'Selected Page has no Instagram Professional account' using errcode = 'P0002'; end if;
  publication := gen_random_uuid(); request_key := gen_random_uuid();
  insert into public.social_publications(id,organization_id,post_id,platform,status,idempotency_key)
    values (publication,target_organization_id,target_post_id,post_row.platform,'publishing',request_key);
  update public.social_posts set status = 'publishing', last_error = null, updated_at = now()
    where organization_id = target_organization_id and id = target_post_id;
  return query select publication, request_key, post_row.platform, post_row.body, selected_page, ig_account, media;
end
$function$;

create function public.finish_manual_meta_publication(target_publication_id uuid, result text, provider_post_identifier text default null, failure_code text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare publication_row public.social_publications%rowtype;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if result not in ('published','failed','unknown') then raise exception 'Invalid publication result' using errcode = '22023'; end if;
  if result = 'published' and (provider_post_identifier is null or length(provider_post_identifier) > 200) then raise exception 'Provider post id required' using errcode = '22023'; end if;
  select * into publication_row from public.social_publications p where p.id = target_publication_id and p.status = 'publishing' for update;
  if not found then raise exception 'Active publication not found' using errcode = 'P0002'; end if;
  update public.social_publications set status = case when result = 'published' then 'published' else 'failed' end,
    provider_post_id = case when result = 'published' then provider_post_identifier else null end,
    error_code = case when result = 'published' then null else left(coalesce(failure_code, result), 80) end,
    completed_at = now() where id = target_publication_id;
  update public.social_posts set status = case when result = 'published' then 'published' else 'failed' end,
    published_at = case when result = 'published' then now() else published_at end,
    provider_post_id = case when result = 'published' then provider_post_identifier else null end,
    last_error = case when result = 'published' then null else left(coalesce(failure_code, result), 80) end,
    updated_at = now() where organization_id = publication_row.organization_id and id = publication_row.post_id;
end
$function$;

revoke all on function public.begin_manual_meta_publication(uuid,uuid) from public, anon, service_role;
revoke all on function public.finish_manual_meta_publication(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.begin_manual_meta_publication(uuid,uuid) to authenticated;
grant execute on function public.finish_manual_meta_publication(uuid,text,text,text) to service_role;
notify pgrst, 'reload schema';
