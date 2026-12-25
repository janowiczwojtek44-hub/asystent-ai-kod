do $preflight$
begin
  if to_regprocedure('public.claim_due_social_jobs(integer,integer)') is null
    or to_regclass('public.social_schedule_jobs') is null
    or to_regclass('public.organization_access') is null then
    raise exception '0023 requires scheduler and system-access migrations';
  end if;
end
$preflight$;

create or replace function public.claim_due_social_jobs(batch_size integer default 10,lease_seconds integer default 120)
returns table(job_id uuid,organization_id uuid,post_id uuid,platform text,post_body text,idempotency_key uuid,lease_token uuid,attempt_number smallint)
language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $function$
begin
  if batch_size not between 1 and 50 or lease_seconds not between 30 and 900 then
    raise exception 'Invalid scheduler batch or lease size' using errcode='22023';
  end if;
  with expired as (
    update public.social_schedule_jobs j set status='uncertain',lease_token=null,lease_expires_at=null,
      error_code='lease_expired_outcome_unknown',completed_at=now()
    where j.status='leased' and j.lease_expires_at<=now()
    returning j.organization_id,j.post_id,j.idempotency_key
  ),posts as (
    update public.social_posts p set status='failed',last_error='lease_expired_outcome_unknown',updated_at=now()
    from expired e where p.organization_id=e.organization_id and p.id=e.post_id returning p.organization_id,p.id
  )
  update public.social_publications publication set status='failed',error_code='lease_expired_outcome_unknown',completed_at=now()
  from expired e where publication.organization_id=e.organization_id and publication.idempotency_key=e.idempotency_key;

  return query
  with candidates as (
    select j.id from public.social_schedule_jobs j
    join public.social_posts p on p.organization_id=j.organization_id and p.id=j.post_id
    join public.organization_social_settings s on s.organization_id=j.organization_id
    left join public.organization_access access on access.organization_id=j.organization_id
    where j.status='queued' and j.scheduled_at<=now() and j.next_attempt_at<=now() and p.status='scheduled'
      and coalesce(access.enabled,true) and (access.valid_until is null or access.valid_until>now())
      and ((s.publication_mode='automatic' and s.automation_enabled) or s.publication_mode='approval')
    order by j.scheduled_at,j.created_at for update of j skip locked limit batch_size
  ),leased as (
    update public.social_schedule_jobs j set status='leased',attempts=j.attempts+1,
      lease_token=gen_random_uuid(),lease_expires_at=now()+make_interval(secs=>lease_seconds)
    from candidates c where j.id=c.id
    returning j.id,j.organization_id,j.post_id,j.platform,j.idempotency_key,j.lease_token,j.attempts
  ),posts as (
    update public.social_posts p set status='publishing',last_error=null,updated_at=now()
    from leased l where p.organization_id=l.organization_id and p.id=l.post_id returning l.id as job_id,p.body
  ),publications as (
    update public.social_publications publication set status='publishing',error_code=null,completed_at=null
    from leased l where publication.organization_id=l.organization_id and publication.idempotency_key=l.idempotency_key
    returning publication.id
  )
  select l.id,l.organization_id,l.post_id,l.platform,p.body,l.idempotency_key,l.lease_token,l.attempts
  from leased l join posts p on p.job_id=l.id;
end
$function$;
revoke all on function public.claim_due_social_jobs(integer,integer) from public,anon,authenticated;
grant execute on function public.claim_due_social_jobs(integer,integer) to service_role;
notify pgrst,'reload schema';
