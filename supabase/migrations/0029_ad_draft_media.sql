do $preflight$
begin
  if to_regclass('public.organization_ad_drafts') is null or to_regclass('public.organization_ad_draft_history') is null
    or to_regclass('public.social_media_assets') is null then
    raise exception '0029 requires group drafts and social media assets';
  end if;
end
$preflight$;

alter table public.organization_ad_drafts add column media_asset_ids uuid[] not null default '{}'::uuid[];
alter table public.organization_ad_drafts add constraint organization_ad_drafts_media_count_check
  check(cardinality(media_asset_ids)<=10);
alter table public.organization_ad_draft_history add column before_media_asset_ids uuid[];
alter table public.organization_ad_draft_history add column after_media_asset_ids uuid[] not null default '{}'::uuid[];
grant insert(organization_id,group_id,title,body,created_by,media_asset_ids) on public.organization_ad_drafts to authenticated;
grant update(title,body,status,updated_at,archived_at,media_asset_ids) on public.organization_ad_drafts to authenticated;

create function public.validate_organization_ad_draft_media()
returns trigger language plpgsql set search_path=pg_catalog,public
as $function$
declare valid_count integer;
begin
  if cardinality(new.media_asset_ids)>10 or cardinality(new.media_asset_ids)<>(select count(distinct id)::integer from unnest(new.media_asset_ids) id) then
    raise exception 'At most ten distinct images may be attached' using errcode='22023';
  end if;
  if cardinality(new.media_asset_ids)=0 then return new; end if;
  select count(*)::integer into valid_count from public.social_media_assets a
  where a.organization_id=new.organization_id and a.id=any(new.media_asset_ids)
    and a.mime_type in ('image/jpeg','image/png','image/webp');
  if valid_count<>cardinality(new.media_asset_ids) then
    raise exception 'Media must be images owned by the same organization' using errcode='42501';
  end if;
  return new;
end
$function$;
revoke all on function public.validate_organization_ad_draft_media() from public,anon,authenticated,service_role;
create trigger organization_ad_draft_media_guard before insert or update of media_asset_ids,organization_id on public.organization_ad_drafts
  for each row execute function public.validate_organization_ad_draft_media();

create function public.prevent_deleting_attached_ad_media()
returns trigger language plpgsql set search_path=pg_catalog,public
as $function$
begin
  if exists(select 1 from public.organization_ad_drafts d where d.organization_id=old.organization_id
    and d.status<>'archived' and old.id=any(d.media_asset_ids)) then
    raise exception 'Image is attached to an active advertising draft' using errcode='23503';
  end if;
  return old;
end
$function$;
revoke all on function public.prevent_deleting_attached_ad_media() from public,anon,authenticated,service_role;
create trigger social_media_asset_ad_draft_restrict_delete before delete on public.social_media_assets
  for each row execute function public.prevent_deleting_attached_ad_media();

create or replace function public.audit_organization_ad_draft_change()
returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare event_action text;
begin
  if tg_op='INSERT' then event_action:='created';
  elsif old.status<>'archived' and new.status='archived' then event_action:='archived';
  elsif old.status<>'copied' and new.status='copied' then event_action:='copied';
  else event_action:='updated'; end if;
  insert into public.organization_ad_draft_history(organization_id,draft_id,action,before_body,after_body,before_media_asset_ids,after_media_asset_ids,actor_user_id)
    values(new.organization_id,new.id,event_action,case when tg_op='INSERT' then null else old.body end,new.body,
      case when tg_op='INSERT' then null else old.media_asset_ids end,new.media_asset_ids,auth.uid());
  return new;
end
$function$;
notify pgrst,'reload schema';
