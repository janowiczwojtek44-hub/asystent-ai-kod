-- Disabled recurring suggestions must never be claimed from the queue.
-- Replacing only the claim logic keeps the existing lease and RLS model.
create or replace function public.claim_due_ai_suggestion_jobs(batch_size integer default 2)
returns table(job_id uuid,organization_id uuid,actor_user_id uuid,scheduled_for timestamptz,platforms text[],suggestions_per_platform smallint,lease_token uuid,attempt_number smallint)
language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $function$
declare due_schedule record;
declare next_local timestamp;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if batch_size not between 1 and 10 then raise exception 'Invalid batch size' using errcode='22023'; end if;

  update public.social_suggestion_jobs j set status='failed',lease_token=null,lease_expires_at=null,
    error_code='lease_expired',completed_at=now()
  where j.status='leased' and j.lease_expires_at<=now();

  for due_schedule in
    select s.organization_id,s.suggestions_next_run_at,s.suggestions_interval_days,s.suggestions_generation_time,
      s.suggestions_timezone,s.suggestions_platforms,s.suggestions_per_platform,s.suggestions_updated_by
    from public.organization_social_settings s
    where s.suggestions_enabled and s.suggestions_next_run_at is not null and s.suggestions_next_run_at<=now()
    order by s.suggestions_next_run_at
    for update skip locked limit 10
  loop
    if not exists(select 1 from pg_timezone_names z where z.name=due_schedule.suggestions_timezone) then
      update public.organization_social_settings as settings set suggestions_enabled=false,suggestions_last_error_code='invalid_timezone',updated_at=now()
        where settings.organization_id=due_schedule.organization_id;
      continue;
    end if;
    insert into public.social_suggestion_jobs(organization_id,actor_user_id,scheduled_for,platforms,suggestions_per_platform)
    select due_schedule.organization_id,due_schedule.suggestions_updated_by,due_schedule.suggestions_next_run_at,
      due_schedule.suggestions_platforms,due_schedule.suggestions_per_platform
    where exists(select 1 from public.organization_members m where m.organization_id=due_schedule.organization_id
      and m.user_id=due_schedule.suggestions_updated_by and m.role in ('owner','admin'))
    on conflict on constraint social_suggestion_jobs_organization_id_scheduled_for_key do nothing;

    next_local := ((now() at time zone due_schedule.suggestions_timezone)::date + due_schedule.suggestions_interval_days)
      + due_schedule.suggestions_generation_time;
    while (next_local at time zone due_schedule.suggestions_timezone) <= now() loop
      next_local := next_local + make_interval(days => due_schedule.suggestions_interval_days);
    end loop;
    update public.organization_social_settings as settings
    set suggestions_next_run_at=next_local at time zone due_schedule.suggestions_timezone,
      suggestions_last_error_code=null,updated_at=now()
    where settings.organization_id=due_schedule.organization_id;
  end loop;

  return query
  with candidate as (
    select j.id from public.social_suggestion_jobs j
    join public.organization_social_settings s on s.organization_id=j.organization_id and s.suggestions_enabled
    where j.status='queued' and j.next_attempt_at<=now()
    order by j.scheduled_for,j.created_at
    for update of j skip locked limit batch_size
  ), claimed as (
    update public.social_suggestion_jobs j set status='leased',attempts=j.attempts+1,
      lease_token=gen_random_uuid(),lease_expires_at=now()+interval '5 minutes'
    from candidate c where j.id=c.id
    returning j.id,j.organization_id,j.actor_user_id,j.scheduled_for,j.platforms,j.suggestions_per_platform,j.lease_token,j.attempts
  )
  select c.id,c.organization_id,c.actor_user_id,c.scheduled_for,c.platforms,c.suggestions_per_platform,c.lease_token,c.attempts
  from claimed c;
end
$function$;
revoke all on function public.claim_due_ai_suggestion_jobs(integer) from public,anon,authenticated;
grant execute on function public.claim_due_ai_suggestion_jobs(integer) to service_role;

-- A disable action makes already queued or leased jobs terminal. This is
-- tenant-scoped and callable only by the trusted server role.
create function public.cancel_disabled_ai_suggestion_jobs(target_organization_id uuid)
returns integer language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare changed integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  update public.social_suggestion_jobs j set status='failed',lease_token=null,lease_expires_at=null,
    error_code='automation_disabled',completed_at=now()
  where j.organization_id=target_organization_id and j.status in ('queued','leased')
    and not exists(select 1 from public.organization_social_settings s
      where s.organization_id=target_organization_id and s.suggestions_enabled);
  get diagnostics changed=row_count;
  return changed;
end
$function$;
revoke all on function public.cancel_disabled_ai_suggestion_jobs(uuid) from public,anon,authenticated;
grant execute on function public.cancel_disabled_ai_suggestion_jobs(uuid) to service_role;
