-- An expired/disabled organization stays discoverable to its own membership but
-- its tenant data is hidden by restrictive RLS policies.
begin;
set local search_path = public, extensions, pg_temp;
create temp table entitlement_fixture (user_id uuid primary key, organization_id uuid);
insert into entitlement_fixture values (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'entitlement-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from entitlement_fixture;
update entitlement_fixture fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
grant select on entitlement_fixture to authenticated;
insert into public.organization_access(organization_id, enabled, valid_until, reason, updated_by)
select organization_id, true, now() - interval '1 day', 'expired', user_id from entitlement_fixture;

select plan(4);
select set_config('request.jwt.claim.sub', (select user_id::text from entitlement_fixture), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',(select user_id::text from entitlement_fixture),'role','authenticated')::text, true);
set local role authenticated;
select is(
  (select allowed from public.check_organization_access((select organization_id from entitlement_fixture))),
  false,
  'the membership can see its expired access status'
);
select is(
  (select count(*) from public.business_profiles where organization_id = (select organization_id from entitlement_fixture)),
  0::bigint,
  'expired organization profile is blocked by RLS'
);
select is(
  (select count(*) from public.organizations where id = (select organization_id from entitlement_fixture)),
  0::bigint,
  'expired organization row is blocked by RLS'
);
select is(
  (select count(*) from public.organization_members where organization_id = (select organization_id from entitlement_fixture) and user_id = auth.uid()),
  1::bigint,
  'a user retains access to their own membership for recovery messaging'
);
select * from finish();
rollback;
