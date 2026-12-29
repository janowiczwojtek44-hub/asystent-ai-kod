-- Keep the post, publication ledger and private queue in the same state when a
-- worker claims or retries a job. This is a forward-only correction to 0013.
do $preflight$
begin
  if to_regclass('public.social_schedule_jobs') is null
    or to_regclass('public.social_publications') is null
    or to_regprocedure('public.claim_due_social_jobs(integer,integer)') is null
    or to_regprocedure('public.finish_social_job(uuid,uuid,text,text,text)') is null then
    raise exception '0014 requires the scheduler queue and worker RPCs from 0013';
  end if;
end
$preflight$;

create or replace function public.claim_due_social_jobs(batch_size integer default 10, lease_seconds integer default 120)
returns table (
  job_id uuid,
  organization_id uuid,
  post_id uuid,
  platform text,
  post_body text,
  idempotency_key uuid,
  lease_token uuid,
  attempt_number smallint
)
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
begin
  if batch_size not between 1 and 50 or lease_seconds not between 30 and 900 then
    raise exception 'Invalid scheduler batch or lease size' using errcode = '22023';
  end if;

  -- A dead worker may have reached the provider. Such jobs need reconciliation,
  -- and are never silently replayed after their lease expires.
  with expired as (
    update public.social_schedule_jobs j
    set status = 'uncertain', lease_token = null, lease_expires_at = null,
        error_code = 'lease_expired_outcome_unknown', completed_at = now()
    where j.status = 'leased' and j.lease_expires_at <= now()
    returning j.organization_id, j.post_id, j.idempotency_key
  ), posts as (
    update public.social_posts p
    set status = 'failed', last_error = 'lease_expired_outcome_unknown', updated_at = now()
    from expired e
    where p.organization_id = e.organization_id and p.id = e.post_id
    returning p.organization_id, p.id
  )
  update public.social_publications publication
  set status = 'failed', error_code = 'lease_expired_outcome_unknown', completed_at = now()
  from expired e
  where publication.organization_id = e.organization_id
    and publication.idempotency_key = e.idempotency_key;

  return query
  with candidates as (
    select j.id
    from public.social_schedule_jobs j
    join public.social_posts p on p.organization_id = j.organization_id and p.id = j.post_id
    join public.organization_social_settings s on s.organization_id = j.organization_id
    where j.status = 'queued' and j.scheduled_at <= now() and j.next_attempt_at <= now()
      and p.status = 'scheduled'
      and ((s.publication_mode = 'automatic' and s.automation_enabled)
        or s.publication_mode = 'approval')
    order by j.scheduled_at, j.created_at
    for update of j skip locked
    limit batch_size
  ), leased as (
    update public.social_schedule_jobs j
    set status = 'leased', attempts = j.attempts + 1,
        lease_token = gen_random_uuid(),
        lease_expires_at = now() + make_interval(secs => lease_seconds)
    from candidates c
    where j.id = c.id
    returning j.id, j.organization_id, j.post_id, j.platform,
      j.idempotency_key, j.lease_token, j.attempts
  ), posts as (
    update public.social_posts p
    set status = 'publishing', last_error = null, updated_at = now()
    from leased l
    where p.organization_id = l.organization_id and p.id = l.post_id
    returning l.id as job_id, p.body
  ), publications as (
    update public.social_publications publication
    set status = 'publishing', error_code = null, completed_at = null
    from leased l
    where publication.organization_id = l.organization_id
      and publication.idempotency_key = l.idempotency_key
    returning publication.id
  )
  select l.id, l.organization_id, l.post_id, l.platform, p.body,
    l.idempotency_key, l.lease_token, l.attempts
  from leased l join posts p on p.job_id = l.id;
end
$function$;
revoke all on function public.claim_due_social_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.claim_due_social_jobs(integer,integer) to service_role;

create or replace function public.finish_social_job(
  target_job_id uuid,
  target_lease_token uuid,
  result text,
  provider_post_identifier text default null,
  failure_code text default null
) returns text
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  job_row public.social_schedule_jobs%rowtype;
  next_job_status text;
  final_error text;
begin
  if result not in ('published','retryable_failure','permanent_failure','unknown') then
    raise exception 'Invalid scheduler result' using errcode = '22023';
  end if;
  if result = 'published' and nullif(trim(provider_post_identifier), '') is null then
    raise exception 'Provider publication identifier is required' using errcode = '22023';
  end if;
  select * into job_row
  from public.social_schedule_jobs j
  where j.id = target_job_id and j.status = 'leased'
    and j.lease_token = target_lease_token and j.lease_expires_at > now()
  for update;
  if not found then raise exception 'Scheduler lease is missing or expired' using errcode = '40001'; end if;

  if result = 'published' then
    next_job_status := 'succeeded';
    update public.social_schedule_jobs set status = next_job_status,
      lease_token = null, lease_expires_at = null, completed_at = now(), error_code = null
    where id = target_job_id;
    update public.social_posts set status = 'published', published_at = now(),
      provider_post_id = provider_post_identifier, last_error = null, updated_at = now()
    where organization_id = job_row.organization_id and id = job_row.post_id;
    update public.social_publications set status = 'published',
      provider_post_id = provider_post_identifier, error_code = null, completed_at = now()
    where organization_id = job_row.organization_id and idempotency_key = job_row.idempotency_key;
  elsif result = 'retryable_failure' and job_row.attempts < job_row.max_attempts then
    next_job_status := 'queued';
    final_error := left(coalesce(failure_code, 'provider_retryable_error'), 80);
    update public.social_schedule_jobs set status = next_job_status,
      lease_token = null, lease_expires_at = null,
      next_attempt_at = now() + make_interval(secs => least(3600, 30 * power(2, attempts)::integer)),
      error_code = final_error
    where id = target_job_id;
    update public.social_posts set status = 'scheduled', last_error = final_error, updated_at = now()
    where organization_id = job_row.organization_id and id = job_row.post_id;
    update public.social_publications set status = 'queued', error_code = final_error, completed_at = null
    where organization_id = job_row.organization_id and idempotency_key = job_row.idempotency_key;
  else
    next_job_status := case when result = 'unknown' then 'uncertain' else 'failed' end;
    final_error := left(coalesce(failure_code,
      case when result = 'unknown' then 'provider_outcome_unknown' else 'provider_permanent_error' end), 80);
    update public.social_schedule_jobs set status = next_job_status,
      lease_token = null, lease_expires_at = null, completed_at = now(), error_code = final_error
    where id = target_job_id;
    update public.social_posts set status = 'failed', last_error = final_error, updated_at = now()
    where organization_id = job_row.organization_id and id = job_row.post_id;
    update public.social_publications set status = 'failed', error_code = final_error, completed_at = now()
    where organization_id = job_row.organization_id and idempotency_key = job_row.idempotency_key;
  end if;
  return next_job_status;
end
$function$;
revoke all on function public.finish_social_job(uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.finish_social_job(uuid,uuid,text,text,text) to service_role;
