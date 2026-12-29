-- Regression checks for media names and tenant-scoped edits from migration 0009.
begin;
set local search_path = public, extensions, pg_temp;

create temp table media_name_tenants(label text primary key, user_id uuid not null, organization_id uuid);
insert into media_name_tenants values ('a', gen_random_uuid(), null), ('b', gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', label || '-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from media_name_tenants;
update media_name_tenants fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
insert into public.social_media_assets(organization_id, storage_path, mime_type, byte_size, created_by, asset_name)
select organization_id, organization_id::text || '/other.jpg', 'image/jpeg', 10, user_id, 'Other tenant file'
from media_name_tenants where label = 'b';
grant select on media_name_tenants to authenticated;

select plan(6);
select ok(
  exists (select 1 from information_schema.columns where table_schema='public'
    and table_name='social_media_assets' and column_name='asset_name' and data_type='text'),
  'media asset display name is stored as text'
);
select ok(
  has_column_privilege('authenticated', 'public.social_media_assets', 'asset_name', 'UPDATE')
    and not has_column_privilege('authenticated', 'public.social_media_assets', 'storage_path', 'UPDATE'),
  'members can rename an asset but cannot move its storage path'
);
select set_config('request.jwt.claim.sub', (select user_id::text from media_name_tenants where label='a'), true);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', (select user_id::text from media_name_tenants where label='a'), 'role', 'authenticated'
)::text, true);
set local role authenticated;
select lives_ok(
  format($sql$insert into public.social_media_assets(organization_id, storage_path, mime_type, byte_size, created_by, asset_name)
    values (%L::uuid, %L, 'image/jpeg', 10, %L::uuid, 'Front window')$sql$,
    (select organization_id from media_name_tenants where label='a'),
    (select organization_id::text || '/front.jpg' from media_name_tenants where label='a'),
    (select user_id from media_name_tenants where label='a')),
  'a member can create media metadata in their own organization'
);
select lives_ok(
  format('update public.social_media_assets set asset_name = %L where storage_path = %L',
    'Front window edited', (select organization_id::text || '/front.jpg' from media_name_tenants where label='a')),
  'a member can rename their organization media'
);
select is(
  (select count(*)::integer from public.social_media_assets
   where organization_id = (select organization_id from media_name_tenants where label='b')),
  0,
  'a member cannot read another organization media asset'
);
reset role;
select throws_ok(
  format($sql$update public.social_media_assets set asset_name = repeat('x', 256)
    where storage_path = %L$sql$,
    (select organization_id::text || '/front.jpg' from media_name_tenants where label='a')),
  '23514', 'new row for relation "social_media_assets" violates check constraint "social_media_assets_asset_name_length_check"',
  'asset names are limited to 255 characters'
);

select * from finish();
rollback;
