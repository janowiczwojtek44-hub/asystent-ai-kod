-- Scheduler state, tenant checks, idempotency and lease completion.
begin;
set local search_path = public, extensions, pg_temp;

create temp table scheduler_fixture (
  label text primary key,
  user_id uuid not null,
  organization_id uuid,
  post_id uuid not null default gen_random_uuid(),
  idempotency_key uuid not null default gen_random_uuid(),
  job_id uuid,
  lease_token uuid
);
insert into scheduler_fixture(label,user_id) values
  ('owner_a',gen_random_uuid()),('owner_b',gen_random_uuid()),('member_a',gen_random_uuid());
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', label || '-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from scheduler_fixture;
update scheduler_fixture f set organization_id = m.organization_id
from public.organization_members m where m.user_id = f.user_id;
insert into scheduler_fixture(label,user_id,organization_id)
select 'retry_a',user_id,organization_id from scheduler_fixture where label='owner_a';
update public.organization_members m set role = 'member'
where m.user_id = (select user_id from scheduler_fixture where label='member_a');
update public.organization_social_settings s set publication_mode='approval'
where s.organization_id in (select organization_id from scheduler_fixture);
insert into public.social_posts(id,organization_id,body,platform,status,created_by)
select post_id,organization_id,'Approved scheduler fixture','facebook','approved',user_id
from scheduler_fixture;
grant select, update on scheduler_fixture to authenticated, service_role;

select plan(26);
select is(
  (select (c.relrowsecurity and c.relforcerowsecurity)::text from pg_class c
   where c.oid='public.social_schedule_jobs'::regclass),
  'true',
  'the scheduler queue forces row-level security'
);
select ok(
  not has_table_privilege('authenticated','public.social_schedule_jobs','SELECT'),
  'authenticated clients cannot read or mutate scheduler jobs directly'
);
select ok(
  not has_function_privilege('anon','public.enqueue_social_publication(uuid,uuid,timestamptz,uuid)','EXECUTE'),
  'anonymous users cannot enqueue publication jobs'
);
select ok(
  not has_function_privilege('authenticated','public.claim_due_social_jobs(integer,integer)','EXECUTE'),
  'browser sessions cannot claim server jobs'
);

select set_config('request.jwt.claim.sub',(select user_id::text from scheduler_fixture where label='owner_a'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from scheduler_fixture where label='owner_a'),'role','authenticated')::text,true);
set local role authenticated;
update scheduler_fixture f set job_id = public.enqueue_social_publication(
  f.organization_id, f.post_id, now() + interval '1 hour', f.idempotency_key
) where f.label in ('owner_a','retry_a');
select ok((select job_id is not null from scheduler_fixture where label='owner_a'),
  'an organization owner can enqueue an approved post');
select is(
  (select job_id from scheduler_fixture where label='owner_a'),
  (select public.enqueue_social_publication(organization_id,post_id,now() + interval '1 hour',idempotency_key)
   from scheduler_fixture where label='owner_a'),
  'a retry with the same idempotency key returns the original job'
);
select is(
  (select status from public.social_posts where id=(select post_id from scheduler_fixture where label='owner_a')),
  'scheduled',
  'enqueueing atomically marks the approved post scheduled'
);
select throws_ok(
  format('select public.enqueue_social_publication(%L::uuid,%L::uuid,now()+interval ''1 hour'',gen_random_uuid())',
    (select organization_id from scheduler_fixture where label='owner_b'),
    (select post_id from scheduler_fixture where label='owner_b')),
  '42501','Active organization membership required',
  'an owner cannot enqueue a different organization post'
);
select set_config('request.jwt.claim.sub',(select user_id::text from scheduler_fixture where label='member_a'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from scheduler_fixture where label='member_a'),'role','authenticated')::text,true);
select throws_ok(
  format('select public.enqueue_social_publication(%L::uuid,%L::uuid,now()+interval ''1 hour'',gen_random_uuid())',
    (select organization_id from scheduler_fixture where label='member_a'),
    (select post_id from scheduler_fixture where label='member_a')),
  '42501','Owner or administrator required',
  'ordinary members cannot enqueue publication jobs'
);
select set_config('request.jwt.claim.sub',(select user_id::text from scheduler_fixture where label='owner_b'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from scheduler_fixture where label='owner_b'),'role','authenticated')::text,true);
update public.organization_social_settings set publication_mode='manual'
where organization_id=(select organization_id from scheduler_fixture where label='owner_b');
select throws_ok(
  format('select public.enqueue_social_publication(%L::uuid,%L::uuid,now()+interval ''1 hour'',gen_random_uuid())',
    (select organization_id from scheduler_fixture where label='owner_b'),
    (select post_id from scheduler_fixture where label='owner_b')),
  '55000','Scheduled publishing is disabled in manual mode',
  'manual mode never enqueues automatic publication'
);
update public.organization_social_settings set publication_mode='automatic',automation_enabled=false
where organization_id=(select organization_id from scheduler_fixture where label='owner_b');
select throws_ok(
  format('select public.enqueue_social_publication(%L::uuid,%L::uuid,now()+interval ''1 hour'',gen_random_uuid())',
    (select organization_id from scheduler_fixture where label='owner_b'),
    (select post_id from scheduler_fixture where label='owner_b')),
  '55000','Automatic publishing is paused',
  'automatic mode remains paused until the owner enables it'
);
reset role;

update public.social_schedule_jobs set scheduled_at=now(),next_attempt_at=now()
where organization_id=(select organization_id from scheduler_fixture where label='owner_a');
update public.social_posts set scheduled_at=now()
where id in (select post_id from scheduler_fixture where label in ('owner_a','retry_a'));
update public.system_feature_flags set enabled=true where feature_key='social_publish';
-- Since 0059 features are default-deny without a package entitlement.
insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
select distinct organization_id,'social_publish',true,now()-interval '1 hour',now()+interval '1 day',(select user_id from scheduler_fixture where label='owner_a')
from scheduler_fixture where organization_id is not null
on conflict(organization_id,feature_key) do update set enabled=true,starts_at=excluded.starts_at,ends_at=excluded.ends_at;
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
update scheduler_fixture f set lease_token = claimed.lease_token
from public.claim_due_social_jobs(10,120) claimed
where claimed.job_id=f.job_id;
select ok((select lease_token is not null from scheduler_fixture where label='owner_a'),
  'service_role claims due jobs with a unique lease token');
select is(
  (select status from public.social_schedule_jobs where id=(select job_id from scheduler_fixture where label='owner_a')),
  'leased',
  'claiming atomically moves a job into leased state'
);
select is(
  (select status from public.social_posts where id=(select post_id from scheduler_fixture where label='owner_a')),
  'publishing',
  'claiming moves the post into publishing state'
);
select is(
  (select status from public.social_publications where organization_id=(select organization_id from scheduler_fixture where label='owner_a') and post_id=(select post_id from scheduler_fixture where label='owner_a')),
  'publishing',
  'claiming updates the publication ledger atomically'
);
select throws_ok(
  format('select public.finish_social_job(%L::uuid,gen_random_uuid(),%L,%L)',
    (select job_id from scheduler_fixture where label='owner_a'),'published','wrong-token-id'),
  '40001','Scheduler lease is missing or expired',
  'a stale or forged lease cannot finalize a job'
);
select is(
  public.finish_social_job(
    (select job_id from scheduler_fixture where label='owner_a'),
    (select lease_token from scheduler_fixture where label='owner_a'),
    'published','provider-fixture-id'),
  'succeeded',
  'the valid lease can finalize a confirmed provider publication'
);
select is(
  public.finish_social_job(
    (select job_id from scheduler_fixture where label='retry_a'),
    (select lease_token from scheduler_fixture where label='retry_a'),
    'retryable_failure',null,'provider_rate_limited'),
  'queued',
  'a confirmed retryable rejection requeues the job with backoff'
);
reset role;
select is(
  (select status from public.social_posts where id=(select post_id from scheduler_fixture where label='owner_a')),
  'published',
  'the post becomes published only after a confirmed worker result'
);
select is(
  (select status from public.social_publications where organization_id=(select organization_id from scheduler_fixture where label='owner_a')
    and post_id=(select post_id from scheduler_fixture where label='owner_a')),
  'published',
  'the publication ledger records the confirmed result'
);
select is(
  (select status from public.social_posts where id=(select post_id from scheduler_fixture where label='retry_a')),
  'scheduled',
  'a retryable failure restores the post to scheduled state'
);
update public.social_schedule_jobs set scheduled_at=now(),next_attempt_at=now()
where id=(select job_id from scheduler_fixture where label='retry_a');
update public.social_posts set scheduled_at=now()
where id=(select post_id from scheduler_fixture where label='retry_a');
select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
update scheduler_fixture f set lease_token = claimed.lease_token
from public.claim_due_social_jobs(10,120) claimed
where f.label='retry_a' and claimed.job_id=f.job_id;
select is(
  (select attempts::integer from public.social_schedule_jobs where id=(select job_id from scheduler_fixture where label='retry_a')),
  2,
  'a retried job increments its attempt counter'
);
update public.social_schedule_jobs set lease_expires_at=now()-interval '1 second'
where id=(select job_id from scheduler_fixture where label='retry_a');
select is(
  (select count(*)::integer from public.claim_due_social_jobs(10,120)),
  0,
  'an expired lease is marked uncertain and never returned for automatic replay'
);
select is(
  (select status from public.social_schedule_jobs where id=(select job_id from scheduler_fixture where label='retry_a')),
  'uncertain',
  'the expired job requires outcome reconciliation'
);
select is(
  (select status from public.social_posts where id=(select post_id from scheduler_fixture where label='retry_a')),
  'failed',
  'the post records an unknown outcome instead of claiming successful publication'
);
select is(
  (select status from public.social_publications where post_id=(select post_id from scheduler_fixture where label='retry_a')),
  'failed',
  'the publication ledger records the expired outcome for operator review'
);

select * from finish();
rollback;
