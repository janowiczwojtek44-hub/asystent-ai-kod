-- Tenant isolation and authorization checks for migration 0007.
-- Run only against a disposable local/test Supabase database.
begin;
set local search_path = public, extensions, pg_temp;

create temp table social_test_tenants (
  label text primary key,
  user_id uuid not null unique,
  organization_id uuid
);
insert into social_test_tenants(label, user_id)
select label, gen_random_uuid()
from (values ('owner_a'), ('owner_b'), ('member_a')) as fixtures(label);

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', label || '-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from social_test_tenants;
update social_test_tenants fixture
set organization_id = membership.organization_id
from public.organization_members membership
where membership.user_id = fixture.user_id;
update public.organization_members membership
set role = 'member'
where membership.user_id = (select user_id from social_test_tenants where label = 'member_a');

grant select on social_test_tenants to authenticated;

-- Seed a second tenant's records as the database owner so the RLS assertions
-- below verify isolation against existing rows, not merely empty tables.
insert into public.social_posts(organization_id, body, platform, status, created_by)
select organization_id, 'Private tenant B post', 'facebook', 'draft', user_id
from social_test_tenants where label = 'owner_b';
insert into public.social_media_assets(organization_id, storage_path, mime_type, byte_size, created_by)
select organization_id, organization_id::text || '/private.jpg', 'image/jpeg', 10, user_id
from social_test_tenants where label = 'owner_b';
insert into public.social_publications(organization_id, post_id, platform, status)
select p.organization_id, p.id, p.platform, 'queued'
from public.social_posts p
where p.body = 'Private tenant B post';

select plan(19);
select is(
  (select count(*)::integer from pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relname = any(array['organization_social_settings','social_posts','social_post_versions','social_media_assets','social_post_media','social_publications','ai_usage'])
     and c.relrowsecurity),
  7,
  'RLS is enabled on every table created by migration 0007'
);
select is(
  (select count(*)::integer from pg_class c
   where c.relnamespace = 'public'::regnamespace
     and c.relname = any(array['organization_social_settings','social_posts','social_post_versions','social_media_assets','social_post_media','social_publications','ai_usage'])
     and c.relforcerowsecurity),
  7,
  'RLS is forced on every tenant table created by migration 0007'
);
select ok(
  not has_function_privilege('anon', 'public.create_social_post(uuid,text,text,text)', 'EXECUTE'),
  'anon cannot create a social post'
);
select ok(
  not has_function_privilege('anon', 'public.set_social_post_status(uuid,uuid,text)', 'EXECUTE'),
  'anon cannot change a social post status'
);
select ok(
  has_function_privilege('authenticated', 'public.create_social_post(uuid,text,text,text)', 'EXECUTE'),
  'authenticated users can call the tenant-checked post creation RPC'
);
select ok(
  not has_column_privilege('authenticated', 'public.social_posts', 'status', 'UPDATE'),
  'authenticated users cannot directly update post status'
);

select set_config('request.jwt.claim.sub', (select user_id::text from social_test_tenants where label = 'owner_a'), true);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', (select user_id::text from social_test_tenants where label = 'owner_a'), 'role', 'authenticated'
)::text, true);
set local role authenticated;
select lives_ok(
  format('select public.create_social_post(%L::uuid, %L, %L, %L)',
    (select organization_id from social_test_tenants where label = 'owner_a'), 'Versioned tenant A post', 'instagram', 'manual'),
  'an organization owner can create a post in their organization'
);
select is(
  (select count(*)::integer from public.social_post_versions v
   join public.social_posts p on p.organization_id = v.organization_id and p.id = v.post_id
   where p.body = 'Versioned tenant A post'),
  1,
  'post creation records its first content version atomically'
);
select is(
  (select count(*)::integer from public.social_posts where body = 'Private tenant B post'),
  0,
  'a member cannot read another organization post'
);
select throws_ok(
  format('select public.create_social_post(%L::uuid, %L, %L, %L)',
    (select organization_id from social_test_tenants where label = 'owner_b'), 'Cross-tenant attempt', 'instagram', 'manual'),
  '42501', 'Organization membership required',
  'the post creation RPC rejects a different organization'
);
select lives_ok(
  format('select public.set_social_post_status(%L::uuid, (select id from public.social_posts where body = %L), %L)',
    (select organization_id from social_test_tenants where label = 'owner_a'), 'Versioned tenant A post', 'approved'),
  'an owner can approve a post in their organization'
);
reset role;

select set_config('request.jwt.claim.sub', (select user_id::text from social_test_tenants where label = 'member_a'), true);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', (select user_id::text from social_test_tenants where label = 'member_a'), 'role', 'authenticated'
)::text, true);
set local role authenticated;
select throws_ok(
  format('select public.set_social_post_status(%L::uuid, (select id from public.social_posts where body = %L), %L)',
    (select organization_id from social_test_tenants where label = 'member_a'), 'Versioned tenant A post', 'approved'),
  '42501', 'Owner or administrator required',
  'a member cannot approve posts'
);
select lives_ok(
  format('select public.create_social_post(%L::uuid, %L, %L, %L)',
    (select organization_id from social_test_tenants where label = 'member_a'), 'Member draft', 'facebook', 'manual'),
  'a member can create a draft in their organization'
);
select is(
  (select count(*)::integer from public.social_posts where body = 'Member draft' and status = 'draft'),
  1,
  'member-created content stays a draft in manual mode'
);
select is(
  (select count(*)::integer from public.organization_social_settings
   where organization_id = (select organization_id from social_test_tenants where label = 'owner_b')),
  0,
  'a member cannot read another organization social settings'
);
select is(
  (select count(*)::integer from public.social_media_assets
   where organization_id = (select organization_id from social_test_tenants where label = 'owner_b')),
  0,
  'a member cannot read another organization media metadata'
);
select is(
  (select count(*)::integer from public.social_publications
   where organization_id = (select organization_id from social_test_tenants where label = 'owner_b')),
  0,
  'a member cannot read another organization publication records'
);
select lives_ok(
  format('update public.organization_social_settings set automation_enabled = true where organization_id = %L::uuid',
    (select organization_id from social_test_tenants where label = 'member_a')),
  'a member setting update is safely filtered by the admin-only RLS policy'
);
reset role;
select is(
  (select automation_enabled from public.organization_social_settings
   where organization_id = (select organization_id from social_test_tenants where label = 'member_a')),
  false,
  'a member update does not change organization automation settings'
);

select * from finish();
rollback;
