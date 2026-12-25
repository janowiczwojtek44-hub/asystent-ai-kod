-- 0058: one-click emergency stop for every background automation of a tenant.
--
-- Additive only: creates one SECURITY DEFINER function. No tables, columns,
-- policies or rows are dropped. Calling it disables future work and makes
-- not-yet-started jobs terminal; it never deletes history. Jobs that a worker
-- has already leased keep their lease so an in-flight provider request can
-- record its real outcome instead of being misreported.

create function public.stop_all_automations(target_organization_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare
  actor uuid := auth.uid();
  gmail_stopped integer := 0;
  suggestions_stopped integer := 0;
  suggestion_jobs_cancelled integer := 0;
  publications_cancelled integer := 0;
begin
  if auth.role() is distinct from 'authenticated' or actor is null then
    raise exception 'Authenticated user required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = actor and m.role in ('owner', 'admin')
  ) then
    raise exception 'Organization owner or administrator required' using errcode = '42501';
  end if;

  update public.organization_automation_settings s
    set enabled = false, mode = 'off', next_run_at = null, updated_by = actor, updated_at = now()
  where s.organization_id = target_organization_id and s.enabled;
  get diagnostics gmail_stopped = row_count;

  update public.organization_social_settings s
    set suggestions_enabled = false, suggestions_next_run_at = null, suggestions_updated_by = actor, updated_at = now()
  where s.organization_id = target_organization_id and s.suggestions_enabled;
  get diagnostics suggestions_stopped = row_count;

  update public.social_suggestion_jobs j
    set status = 'failed', error_code = 'stopped_by_user', completed_at = now()
  where j.organization_id = target_organization_id and j.status = 'queued';
  get diagnostics suggestion_jobs_cancelled = row_count;

  with cancelled as (
    update public.social_schedule_jobs j
      set status = 'failed', error_code = 'stopped_by_user', completed_at = now()
    where j.organization_id = target_organization_id and j.status = 'queued'
    returning j.post_id, j.idempotency_key
  ), publications as (
    update public.social_publications p
      set status = 'failed', error_code = 'stopped_by_user', completed_at = now()
    from cancelled c
    where p.organization_id = target_organization_id and p.idempotency_key = c.idempotency_key and p.status = 'queued'
    returning p.id
  ), posts as (
    update public.social_posts p
      set status = 'approved', scheduled_at = null, updated_at = now()
    from cancelled c
    where p.organization_id = target_organization_id and p.id = c.post_id and p.status = 'scheduled'
    returning p.id
  )
  select count(*) into publications_cancelled from cancelled;

  return jsonb_build_object(
    'gmail_automations_stopped', gmail_stopped,
    'suggestion_schedules_stopped', suggestions_stopped,
    'suggestion_jobs_cancelled', suggestion_jobs_cancelled,
    'scheduled_publications_cancelled', publications_cancelled
  );
end
$function$;

revoke all on function public.stop_all_automations(uuid) from public, anon, service_role;
grant execute on function public.stop_all_automations(uuid) to authenticated;
