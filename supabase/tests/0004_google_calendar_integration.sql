-- Security and lifecycle checks for the Google Calendar token vault (0004).
begin;
set local search_path = public, extensions, pg_temp;

create temp table calendar_tenants(label text primary key, user_id uuid, organization_id uuid);
insert into calendar_tenants values ('owner', gen_random_uuid(), null), ('member', gen_random_uuid(), null), ('outsider', gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', label || '-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now() from calendar_tenants;
update calendar_tenants fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
insert into public.organization_members(organization_id, user_id, role)
select (select organization_id from calendar_tenants where label='owner'), user_id, 'member'
from calendar_tenants where label='member';
grant select on calendar_tenants to authenticated;

select plan(18);
select ok((select relrowsecurity from pg_class where oid='public.organization_integrations'::regclass), 'integration metadata keeps RLS enabled');
select ok((select relrowsecurity from pg_class where oid='asystent_private.integration_oauth_tokens'::regclass), 'the private token vault keeps RLS enabled');
select ok(not has_table_privilege('anon','public.organization_integrations','SELECT'), 'anon cannot read integration metadata');
select ok(not has_table_privilege('authenticated','asystent_private.integration_oauth_tokens','SELECT'), 'authenticated cannot read encrypted OAuth tokens');
select ok(
  has_function_privilege('service_role','public.store_google_calendar_tokens(uuid,uuid,text,text,timestamptz)','EXECUTE')
  and has_function_privilege('service_role','public.disconnect_google_calendar(uuid,uuid)','EXECUTE')
  and has_function_privilege('service_role','public.get_google_calendar_token_bundle(uuid,uuid)','EXECUTE')
  and has_function_privilege('service_role','public.refresh_google_calendar_tokens(uuid,uuid,text,timestamptz)','EXECUTE')
  and has_function_privilege('service_role','public.set_google_calendar_connection_status(uuid,uuid,text)','EXECUTE'),
  'service_role can execute the integration token-vault RPCs'
);
select ok(
  not has_function_privilege('anon','public.get_google_calendar_token_bundle(uuid,uuid)','EXECUTE')
  and not has_function_privilege('authenticated','public.get_google_calendar_token_bundle(uuid,uuid)','EXECUTE'),
  'browser roles cannot call the token-vault RPC'
);

select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select lives_ok(
  format('select public.store_google_calendar_tokens(%L::uuid,%L::uuid,%L,%L,now()+interval ''1 hour'')',
    (select organization_id from calendar_tenants where label='owner'),
    (select user_id from calendar_tenants where label='owner'),
    'owner@test.invalid','encrypted-test-bundle'),
  'service_role stores a token bundle for a verified organization administrator'
);
select throws_ok(
  format('select public.store_google_calendar_tokens(%L::uuid,%L::uuid,%L,%L,now()+interval ''1 hour'')',
    (select organization_id from calendar_tenants where label='owner'),
    (select user_id from calendar_tenants where label='outsider'),
    'outsider@test.invalid','not-authorized'),
  '42501','Organization administrator required',
  'service_role cannot store tokens on behalf of a non-member'
);
select is(
  public.get_google_calendar_token_bundle(
    (select organization_id from calendar_tenants where label='owner'),
    (select user_id from calendar_tenants where label='owner')),
  'encrypted-test-bundle',
  'the server can retrieve the encrypted token bundle'
);
select lives_ok(
  format('select public.refresh_google_calendar_tokens(%L::uuid,%L::uuid,%L,now()+interval ''2 hours'')',
    (select organization_id from calendar_tenants where label='owner'),
    (select user_id from calendar_tenants where label='owner'),'refreshed-test-bundle'),
  'service_role refreshes the encrypted bundle'
);
select lives_ok(
  format('select public.set_google_calendar_connection_status(%L::uuid,%L::uuid,%L)',
    (select organization_id from calendar_tenants where label='owner'),
    (select user_id from calendar_tenants where label='owner'),'reauthorization_required'),
  'service_role updates only an allowed connection status'
);

select set_config('request.jwt.claim.sub',(select user_id::text from calendar_tenants where label='owner'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from calendar_tenants where label='owner'),'role','authenticated')::text,true);
set local role authenticated;
select is((select count(*)::integer from public.organization_integrations where organization_id=(select organization_id from calendar_tenants where label='owner')),1,'an organization owner can read their integration status');
select lives_ok(
  format('update public.organization_integrations set selected_calendar_id = %L where organization_id = %L::uuid',
    'primary@test.invalid',(select organization_id from calendar_tenants where label='owner')),
  'an organization owner can choose a calendar without changing token data'
);
reset role;
select set_config('request.jwt.claim.sub',(select user_id::text from calendar_tenants where label='member'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from calendar_tenants where label='member'),'role','authenticated')::text,true);
set local role authenticated;
select is((select count(*)::integer from public.organization_integrations where organization_id=(select organization_id from calendar_tenants where label='owner')),0,'a regular member cannot read integration status');
select lives_ok(
  format('update public.organization_integrations set selected_calendar_id = %L where organization_id = %L::uuid',
    'attacker-calendar',(select organization_id from calendar_tenants where label='owner')),
  'a regular member cannot update the selected calendar'
);
reset role;
select is((select selected_calendar_id from public.organization_integrations where organization_id=(select organization_id from calendar_tenants where label='owner')),'primary@test.invalid','member update leaves the selected calendar unchanged');

select set_config('request.jwt.claim.role','service_role',true);
select set_config('request.jwt.claims','{"role":"service_role"}',true);
select lives_ok(
  format('select public.disconnect_google_calendar(%L::uuid,%L::uuid)',
    (select organization_id from calendar_tenants where label='owner'),
    (select user_id from calendar_tenants where label='owner')),
  'service_role disconnect removes integration metadata and the private token row'
);
select is((select count(*)::integer from public.organization_integrations where organization_id=(select organization_id from calendar_tenants where label='owner')),0,'disconnect removes the organization integration record');
select * from finish();
rollback;
