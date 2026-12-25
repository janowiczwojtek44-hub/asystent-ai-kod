-- Disposable-database integration checks for migration 0005.
-- These create only transactional fixtures and roll everything back.
begin;

select plan(9);

create temp table booking_lock_fixture (
  user_id uuid not null,
  organization_id uuid not null,
  calendar_id text not null
);

insert into booking_lock_fixture
select gen_random_uuid(), gen_random_uuid(), 'primary@test.invalid';

insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated',
       'lock-' || user_id::text || '@test.invalid', '', now(), '{}'::jsonb,
       '{}'::jsonb, now(), now()
from booking_lock_fixture;

update booking_lock_fixture as f
set organization_id = m.organization_id
from public.organization_members as m
where m.user_id = f.user_id;

insert into public.organization_integrations (
  organization_id, provider, selected_calendar_id
)
select organization_id, 'google_calendar', calendar_id
from booking_lock_fixture;

select ok(
  (select confdeltype = 'c'
   from pg_constraint
   where conname = 'google_calendar_booking_lock_integration_fk'),
  'integration deletion cascades to its stale booking lock'
);
select ok(
  not has_function_privilege('anon', 'public.acquire_google_calendar_booking_lock(uuid,uuid,text,uuid)', 'EXECUTE')
    and not has_function_privilege('authenticated', 'public.acquire_google_calendar_booking_lock(uuid,uuid,text,uuid)', 'EXECUTE'),
  'booking-lock RPCs are unavailable to anon and authenticated'
);
select ok(
  has_function_privilege('service_role', 'public.acquire_google_calendar_booking_lock(uuid,uuid,text,uuid)', 'EXECUTE')
    and has_function_privilege('service_role', 'public.release_google_calendar_booking_lock(uuid,uuid,text,uuid)', 'EXECUTE'),
  'server role can acquire and release booking locks'
);

select set_config('request.jwt.claim.sub', (select user_id::text from booking_lock_fixture), true);
select set_config('request.jwt.claim.role', 'service_role', true);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', (select user_id::text from booking_lock_fixture), 'role', 'service_role'
)::text, true);

select is(
  public.acquire_google_calendar_booking_lock(
    (select organization_id from booking_lock_fixture),
    (select user_id from booking_lock_fixture),
    (select calendar_id from booking_lock_fixture),
    '10000000-0000-4000-8000-000000000001'
  ), true,
  'first request acquires the calendar lock'
);
select is(
  public.acquire_google_calendar_booking_lock(
    (select organization_id from booking_lock_fixture),
    (select user_id from booking_lock_fixture),
    (select calendar_id from booking_lock_fixture),
    '10000000-0000-4000-8000-000000000002'
  ), false,
  'a concurrent request cannot replace an unexpired lock'
);
select lives_ok(
  $$select public.release_google_calendar_booking_lock(
      (select organization_id from booking_lock_fixture),
      (select user_id from booking_lock_fixture),
      (select calendar_id from booking_lock_fixture),
      '10000000-0000-4000-8000-000000000002'
    )$$,
  'a stale token cannot release another request lock'
);
select is(
  public.acquire_google_calendar_booking_lock(
    (select organization_id from booking_lock_fixture),
    (select user_id from booking_lock_fixture),
    (select calendar_id from booking_lock_fixture),
    '10000000-0000-4000-8000-000000000003'
  ), false,
  'a stale release leaves the active lock intact'
);
update asystent_private.google_calendar_booking_locks
set expires_at = now() - interval '1 second'
where organization_id = (select organization_id from booking_lock_fixture);
select is(
  public.acquire_google_calendar_booking_lock(
    (select organization_id from booking_lock_fixture),
    (select user_id from booking_lock_fixture),
    (select calendar_id from booking_lock_fixture),
    '10000000-0000-4000-8000-000000000004'
  ), true,
  'a request can safely take over an expired lease'
);
-- Disconnect must also clean up a live row if its former process never released it.
delete from public.organization_integrations
where organization_id = (select organization_id from booking_lock_fixture)
  and provider = 'google_calendar';

select is(
  (select count(*)::integer from asystent_private.google_calendar_booking_locks
   where organization_id = (select organization_id from booking_lock_fixture)),
  0,
  'disconnect cascades a lock row that its former process did not release'
);

select * from finish();
rollback;
