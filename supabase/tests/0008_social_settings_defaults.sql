-- Regression checks for migration 0008. Transactional fixtures are rolled back.
begin;
set local search_path = public, extensions, pg_temp;

create temp table social_settings_fixture (user_id uuid primary key, organization_id uuid);
insert into social_settings_fixture values (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'settings-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from social_settings_fixture;
update social_settings_fixture fixture
set organization_id = membership.organization_id
from public.organization_members membership
where membership.user_id = fixture.user_id;

grant select on social_settings_fixture to authenticated;
select plan(9);
select ok(
  has_table_privilege('authenticated', 'public.social_post_versions', 'INSERT'),
  'authenticated can append post versions through the organization-scoped RLS policy'
);
select ok(
  not has_table_privilege('anon', 'public.social_post_versions', 'INSERT'),
  'anon cannot append post versions'
);
select ok(
  not has_function_privilege('authenticated', 'public.ensure_organization_social_settings()', 'EXECUTE')
    and not has_function_privilege('anon', 'public.ensure_organization_social_settings()', 'EXECUTE'),
  'the trigger helper cannot be called directly through the API'
);
select ok(
  exists (select 1 from pg_trigger where tgrelid = 'public.organizations'::regclass
    and tgname = 'on_organization_created_social_settings' and not tgisinternal),
  'a trigger initializes settings for new organizations'
);
select is(
  (select count(*)::integer from public.organization_social_settings
   where organization_id = (select organization_id from social_settings_fixture)),
  1,
  'creating a new Auth user creates one default social-settings row for its organization'
);
select is(
  (select publication_mode from public.organization_social_settings
   where organization_id = (select organization_id from social_settings_fixture)),
  'manual',
  'new organizations start in manual publication mode'
);
select is(
  (select automation_enabled from public.organization_social_settings
   where organization_id = (select organization_id from social_settings_fixture)),
  false,
  'new organizations do not enable automatic publication'
);
update public.organization_social_settings
set publication_mode = 'approval'
where organization_id = (select organization_id from social_settings_fixture);
select set_config('request.jwt.claim.sub',(select user_id::text from social_settings_fixture),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from social_settings_fixture),'role','authenticated')::text,true);
set local role authenticated;
select lives_ok(
  format('select public.create_social_post(%L::uuid,%L,%L,%L)',
    (select organization_id from social_settings_fixture),'Approval-mode draft','instagram','manual'),
  'a member can create a post while approval mode is selected'
);
select is(
  (select status from public.social_posts where body='Approval-mode draft'),
  'pending_approval',
  'approval mode places new posts in the pending-approval queue'
);

select * from finish();
rollback;
