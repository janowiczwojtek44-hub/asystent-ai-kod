-- Tenant boundaries and server-only token vault coverage for Meta OAuth.
begin;
set local search_path = public, extensions, pg_temp;

create temp table meta_fixture (user_id uuid primary key, organization_id uuid);
insert into meta_fixture values (gen_random_uuid(), null), (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'meta-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from meta_fixture;
update meta_fixture fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
grant select on meta_fixture to authenticated, service_role;

select plan(7);
select ok(
  (select relrowsecurity and relforcerowsecurity from pg_class where oid = 'public.organization_meta_pages'::regclass),
  'Meta Page metadata has forced RLS'
);
select ok(
  not has_table_privilege('authenticated', 'asystent_private.integration_oauth_tokens', 'SELECT')
    and not has_table_privilege('service_role', 'asystent_private.integration_oauth_tokens', 'SELECT'),
  'OAuth token bundles are not directly readable, including by the API service role'
);
select ok(
  has_function_privilege('service_role', 'public.store_meta_connection(uuid,uuid,text,text,timestamptz,jsonb)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.store_meta_connection(uuid,uuid,text,text,timestamptz,jsonb)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.get_meta_token_bundle(uuid,uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.get_meta_token_bundle(uuid,uuid)', 'EXECUTE'),
  'only the server role can persist or retrieve Meta token bundles'
);

select set_config('request.jwt.claim.role', 'service_role', true);
set local role service_role;
select public.store_meta_connection(
  (select organization_id from meta_fixture order by user_id limit 1),
  (select user_id from meta_fixture order by user_id limit 1),
  'Meta Owner', 'encrypted-bundle-placeholder', now() + interval '50 days',
  '[{"id":"123","name":"Firma","tasks":["CREATE_CONTENT"],"instagramAccountId":"456","instagramUsername":"firma_ig"}]'::jsonb
);
select public.store_meta_connection(
  (select organization_id from meta_fixture order by user_id desc limit 1),
  (select user_id from meta_fixture order by user_id desc limit 1),
  'Other Owner', 'other-encrypted-bundle-placeholder', now() + interval '50 days',
  '[{"id":"789","name":"Inna firma","tasks":[]}]'::jsonb
);
select public.select_meta_page(
  (select organization_id from meta_fixture order by user_id limit 1),
  (select user_id from meta_fixture order by user_id limit 1), '123'
);
reset role;

select set_config('request.jwt.claim.sub', (select user_id::text from meta_fixture order by user_id limit 1), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',(select user_id::text from meta_fixture order by user_id limit 1),'role','authenticated')::text, true);
set local role authenticated;
select is(
  (select count(*) from public.organization_meta_pages where page_id = '123'), 1::bigint,
  'an organization owner can read its own selected Page metadata'
);
select is(
  (select count(*) from public.organization_meta_pages where page_id = '789'), 0::bigint,
  'an owner cannot read another organization Page metadata'
);
select is(
  (select selected_meta_page_id from public.organization_integrations where provider = 'meta'), '123',
  'the selected Page is stored as tenant-scoped metadata'
);
reset role;
update public.organization_members set role = 'member'
where user_id = (select user_id from meta_fixture order by user_id limit 1);
select set_config('request.jwt.claim.sub', (select user_id::text from meta_fixture order by user_id limit 1), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',(select user_id::text from meta_fixture order by user_id limit 1),'role','authenticated')::text, true);
set local role authenticated;
select is(
  (select count(*) from public.organization_meta_pages where page_id = '123'), 0::bigint,
  'ordinary members cannot read Meta account metadata'
);
select * from finish();
rollback;
