-- Durable tenant-scoped publication queue. Expired leases are marked uncertain
-- instead of replayed automatically, preventing accidental duplicate posts.
do $preflight$
begin
  if to_regclass('public.social_posts') is null
    or to_regclass('public.social_publications') is null
    or to_regclass('public.organization_social_settings') is null
    or to_regclass('public.organization_members') is null then
    raise exception '0013 requires the social-content and organization migrations';
  end if;
  if to_regclass('public.social_schedule_jobs') is not null then
    raise exception '0013 queue already exists; reconcile migration history';
  end if;
end
$preflight$;

create table public.social_schedule_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  post_id uuid not null,
  platform text not null check (platform in ('instagram','facebook','linkedin','google_business')),
  idempotency_key uuid not null,
  scheduled_at timestamptz not null,
  status text not null default 'queued' check (status in ('queued','leased','succeeded','failed','uncertain')),
  attempts smallint not null default 0 check (attempts between 0 and 10),
  max_attempts smallint not null default 5 check (max_attempts between 1 and 10),
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  error_code text check (error_code is null or char_length(error_code) <= 80),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (organization_id, post_id) references public.social_posts(organization_id, id) on delete cascade,
  unique (organization_id, idempotency_key),
  unique (organization_id, post_id),
  check ((status = 'leased') = (lease_token is not null and lease_expires_at is not null)),
  check ((status in ('succeeded','failed','uncertain')) = (completed_at is not null))
);
create index social_schedule_jobs_due_idx
  on public.social_schedule_jobs(next_attempt_at, scheduled_at, created_at)
  where status = 'queued';
create index social_schedule_jobs_expired_lease_idx
  on public.social_schedule_jobs(lease_expires_at)
  where status = 'leased';

alter table public.social_schedule_jobs enable row level security;
alter table public.social_schedule_jobs force row level security;
revoke all on public.social_schedule_jobs from public, anon, authenticated;
grant select, insert, update on public.social_schedule_jobs to service_role;
grant insert, update on public.social_publications to service_role;

create function public.enqueue_social_publication(
  target_organization_id uuid,
  target_post_id uuid,
  publish_at timestamptz,
  request_idempotency_key uuid
) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare
  actor_role text;
  publication_mode text;
  post_row record;
  existing_job public.social_schedule_jobs%rowtype;
  new_job_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select m.role into actor_role
  from public.organization_members m
  where m.organization_id = target_organization_id and m.user_id = auth.uid();
  if actor_role is null or actor_role not in ('owner','admin') then
    raise exception 'Owner or administrator required' using errcode = '42501';
  end if;
  if publish_at is null or publish_at < now() + interval '10 seconds'
    or publish_at > now() + interval '1 year' or request_idempotency_key is null then
    raise exception 'Invalid schedule time or idempotency key' using errcode = '22023';
  end if;

  select s.publication_mode into publication_mode
  from public.organization_social_settings s
  where s.organization_id = target_organization_id;
  if publication_mode is null or publication_mode not in ('approval','automatic') then
    raise exception 'Scheduled publishing is disabled in manual mode' using errcode = '55000';
  end if;
  if publication_mode = 'automatic' and not exists (
    select 1 from public.organization_social_settings s
    where s.organization_id = target_organization_id and s.automation_enabled
  ) then
    raise exception 'Automatic publishing is paused' using errcode = '55000';
  end if;

  select * into existing_job
  from public.social_schedule_jobs j
  where j.organization_id = target_organization_id and j.idempotency_key = request_idempotency_key;
  if found then
    if existing_job.post_id = target_post_id and existing_job.scheduled_at = publish_at then
      return existing_job.id;
    end if;
    raise exception 'Idempotency key was already used for different schedule data' using errcode = '23505';
  end if;

  select p.id, p.organization_id, p.platform, p.status
  into post_row
  from public.social_posts p
  where p.organization_id = target_organization_id and p.id = target_post_id
  for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  if post_row.status <> 'approved' then
    raise exception 'Only approved posts can be scheduled' using errcode = '55000';
  end if;

  insert into public.social_schedule_jobs(
    organization_id, post_id, platform, idempotency_key, scheduled_at
  ) values (
    target_organization_id, target_post_id, post_row.platform, request_idempotency_key, publish_at
  ) returning id into new_job_id;
  update public.social_posts
  set status = 'scheduled', scheduled_at = publish_at, updated_at = now()
  where organization_id = target_organization_id and id = target_post_id;
  insert into public.social_publications(
    organization_id, post_id, platform, status, idempotency_key
  ) values (
    target_organization_id, target_post_id, post_row.platform, 'queued', request_idempotency_key
  );
  return new_job_id;
exception
  when unique_violation then
    raise exception 'Post is already scheduled or idempotency key was already used' using errcode = '23505';
end
$function$;
revoke all on function public.enqueue_social_publication(uuid,uuid,timestamptz,uuid) from public, anon;
grant execute on function public.enqueue_social_publication(uuid,uuid,timestamptz,uuid) to authenticated;

create function public.claim_due_social_jobs(batch_size integer default 10, lease_seconds integer default 120)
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

  -- A worker may have reached the provider before it died. Do not replay an
  -- expired lease automatically; mark the outcome uncertain for reconciliation.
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
  )
  update public.social_schedule_jobs j
  set status = 'leased', attempts = j.attempts + 1,
      lease_token = gen_random_uuid(),
      lease_expires_at = now() + make_interval(secs => lease_seconds)
  from candidates c, public.social_posts p
  where j.id = c.id and p.organization_id = j.organization_id and p.id = j.post_id
  returning j.id, j.organization_id, j.post_id, j.platform, p.body,
    j.idempotency_key, j.lease_token, j.attempts;
end
$function$;
revoke all on function public.claim_due_social_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.claim_due_social_jobs(integer,integer) to service_role;

create function public.finish_social_job(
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

comment on table public.social_schedule_jobs is
  'Private server queue for scheduled posts; expired leases become uncertain and are never silently replayed.';
notify pgrst, 'reload schema';
