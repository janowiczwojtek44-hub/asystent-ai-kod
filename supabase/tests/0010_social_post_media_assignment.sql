-- Tenant and editability checks for 0010's atomic media assignment RPC.
begin;
set local search_path = public, extensions, pg_temp;

create temp table media_link_fixture(label text primary key, user_id uuid, organization_id uuid, post_id uuid, published_post_id uuid, other_asset_id uuid);
insert into media_link_fixture(label, user_id) values ('a', gen_random_uuid()), ('b', gen_random_uuid());
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', label || '-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now() from media_link_fixture;
update media_link_fixture fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
insert into public.social_posts(organization_id, body, platform, status, created_by)
select organization_id, label || ' editable post', 'instagram', 'draft', user_id from media_link_fixture where label='a';
insert into public.social_posts(organization_id, body, platform, status, created_by)
select organization_id, label || ' published post', 'instagram', 'published', user_id from media_link_fixture where label='a';
update media_link_fixture fixture set post_id = post.id
from public.social_posts post where post.body='a editable post';
update media_link_fixture fixture set published_post_id = post.id
from public.social_posts post where post.body='a published post';
insert into public.social_media_assets(organization_id, storage_path, mime_type, byte_size, created_by, asset_name)
select organization_id, organization_id::text || '/asset-' || n::text || '.jpg', 'image/jpeg', 10, user_id, 'Asset ' || n::text
from media_link_fixture cross join generate_series(1, 2) as items(n) where label='a';
insert into public.social_media_assets(organization_id, storage_path, mime_type, byte_size, created_by, asset_name)
select organization_id, organization_id::text || '/other.jpg', 'image/jpeg', 10, user_id, 'Other tenant asset'
from media_link_fixture where label='b';
update media_link_fixture fixture
set other_asset_id = asset.id
from public.social_media_assets asset
where fixture.label='b' and asset.storage_path = fixture.organization_id::text || '/other.jpg';
grant select on media_link_fixture to authenticated;

select plan(8);
select ok(not has_function_privilege('anon', 'public.set_social_post_media(uuid,uuid,uuid[])', 'EXECUTE'), 'anon cannot assign post media');
select ok(has_function_privilege('authenticated', 'public.set_social_post_media(uuid,uuid,uuid[])', 'EXECUTE'), 'authenticated can call the membership-checked media assignment RPC');
select set_config('request.jwt.claim.sub', (select user_id::text from media_link_fixture where label='a'), true);
select set_config('request.jwt.claims', jsonb_build_object('sub', (select user_id::text from media_link_fixture where label='a'), 'role', 'authenticated')::text, true);
set local role authenticated;
select lives_ok(
  format('select public.set_social_post_media(%L::uuid,%L::uuid,%L::uuid[])',
    (select organization_id from media_link_fixture where label='a'),
    (select post_id from media_link_fixture where label='a'),
    (select array_agg(id order by asset_name) from public.social_media_assets where organization_id=(select organization_id from media_link_fixture where label='a'))),
  'a member can attach media belonging to their organization to an editable post'
);
select is((select count(*)::integer from public.social_post_media where post_id=(select post_id from media_link_fixture where label='a')), 2, 'the requested media links are saved');
select throws_ok(
  format('select public.set_social_post_media(%L::uuid,%L::uuid,array[%L::uuid])',
    (select organization_id from media_link_fixture where label='a'),
    (select post_id from media_link_fixture where label='a'),
    (select other_asset_id from media_link_fixture where label='b')),
  '42501', 'Every selected media asset must belong to the organization', 'cross-tenant media assignment is rejected');
select is((select count(*)::integer from public.social_post_media where post_id=(select post_id from media_link_fixture where label='a')), 2, 'a rejected cross-tenant change leaves the existing links intact');
select throws_ok(
  format('select public.set_social_post_media(%L::uuid,%L::uuid,array[]::uuid[])',
    (select organization_id from media_link_fixture where label='a'),
    (select published_post_id from media_link_fixture where label='a')),
  'P0002', 'Editable post not found', 'published posts cannot have their media changed');
select lives_ok(
  format('select public.set_social_post_media(%L::uuid,%L::uuid,array[]::uuid[])',
    (select organization_id from media_link_fixture where label='a'),
    (select post_id from media_link_fixture where label='a')),
  'a member can remove media links from their editable post'
);

select * from finish();
rollback;
