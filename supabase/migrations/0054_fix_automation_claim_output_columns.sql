-- Qualify the final tenant join to avoid collision with RETURNS TABLE output variables.
create or replace function public.claim_due_automations(batch_size integer default 10)
returns table(run_id uuid,organization_id uuid,automation_key text,mode text,interval_minutes smallint,
  timezone text,weekdays smallint[],active_start time,active_end time,quiet_hours_enabled boolean,quiet_start time,quiet_end time,
  ai_provider_consent boolean,ai_cost_consent boolean,automation_consent boolean,scheduled_for timestamptz)
language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or batch_size not between 1 and 50 then
    raise exception 'Server role and valid batch size required' using errcode='42501';
  end if;
  return query
  with eligible as (
    select s.organization_id,s.automation_key,s.next_run_at
    from public.organization_automation_settings s
    where s.enabled and s.next_run_at<=now() and s.automation_consent
      and extract(isodow from (now() at time zone s.timezone))::smallint=any(s.weekdays)
      and (now() at time zone s.timezone)::time>=s.active_start
      and (now() at time zone s.timezone)::time<s.active_end
      and (not s.quiet_hours_enabled or not (
        case when s.quiet_start<s.quiet_end then (now() at time zone s.timezone)::time>=s.quiet_start and (now() at time zone s.timezone)::time<s.quiet_end
        else (now() at time zone s.timezone)::time>=s.quiet_start or (now() at time zone s.timezone)::time<s.quiet_end end))
      and (s.mode<>'prepare' or (s.ai_provider_consent and s.ai_cost_consent))
    order by s.next_run_at,s.organization_id
    for update skip locked limit batch_size
  ), reserved as (
    update public.organization_automation_settings s
      set next_run_at=now()+make_interval(mins=>s.interval_minutes)+make_interval(secs=>(random()*least(600,s.interval_minutes*6))::integer),updated_at=now()
    from eligible e where s.organization_id=e.organization_id and s.automation_key=e.automation_key
    returning s.*,(select e.next_run_at from eligible e where e.organization_id=s.organization_id and e.automation_key=s.automation_key) as due_at
  ), logged as (
    insert into public.automation_runs(organization_id,automation_key,scheduled_for)
    select r.organization_id,r.automation_key,r.due_at from reserved r
    on conflict on constraint automation_runs_organization_id_automation_key_scheduled_fo_key do nothing
    returning automation_runs.id,automation_runs.organization_id,automation_runs.automation_key,automation_runs.scheduled_for
  )
  select l.id,r.organization_id,r.automation_key,r.mode,r.interval_minutes,r.timezone,r.weekdays,r.active_start,r.active_end,
    r.quiet_hours_enabled,r.quiet_start,r.quiet_end,r.ai_provider_consent,r.ai_cost_consent,r.automation_consent,l.scheduled_for
  from logged l join reserved r on l.organization_id=r.organization_id and l.automation_key=r.automation_key;
end
$function$;
revoke all on function public.claim_due_automations(integer) from public,anon,authenticated;
grant execute on function public.claim_due_automations(integer) to service_role;
notify pgrst,'reload schema';
