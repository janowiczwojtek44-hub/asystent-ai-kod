begin;
set local search_path = public, extensions, pg_temp;
create temp table entitlement_note_fixture (user_id uuid primary key, organization_id uuid);
insert into entitlement_note_fixture values (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'reason-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from entitlement_note_fixture;
update entitlement_note_fixture fixture set organization_id = membership.organization_id
from public.organization_members membership where membership.user_id = fixture.user_id;
insert into public.organization_access(organization_id, enabled, valid_until, reason, updated_by)
select organization_id, false, null, 'private billing investigation note', user_id from entitlement_note_fixture;
grant select on entitlement_note_fixture to authenticated;

select plan(2);
select set_config('request.jwt.claim.sub', (select user_id::text from entitlement_note_fixture), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',(select user_id::text from entitlement_note_fixture),'role','authenticated')::text, true);
set local role authenticated;
select is(
  (select reason from public.check_organization_access((select organization_id from entitlement_note_fixture))),
  'Organization access disabled or expired',
  'members receive a generic access message, not the system administrator note'
);
select is(
  (select allowed from public.check_organization_access((select organization_id from entitlement_note_fixture))),
  false,
  'the generic response preserves the denied access decision'
);
select * from finish();
rollback;
