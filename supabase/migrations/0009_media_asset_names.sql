-- Add an editable display name for gallery assets without rewriting stored data.
do $preflight$
begin
  if to_regclass('public.social_media_assets') is null then
    raise exception '0009 requires public.social_media_assets from migration 0007';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'social_media_assets' and column_name = 'asset_name'
  ) then
    raise exception 'social_media_assets.asset_name already exists; inspect it before applying 0009';
  end if;
end
$preflight$;

alter table public.social_media_assets
  add column asset_name text not null default '',
  add constraint social_media_assets_asset_name_length_check
    check (char_length(asset_name) <= 255);

grant update (asset_name) on public.social_media_assets to authenticated;
