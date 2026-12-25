-- Propozycje postów a zajęte darmowe AI.
-- Dotąd nieudane zadanie ponawialiśmy po 2 i 4 minutach, a potem przepadało aż do następnego terminu.
-- Przeciążenie darmowych modeli trwa zwykle dłużej, więc przy awarii u dostawcy czekamy 20 i 40 minut.
-- Reszta funkcji bez zmian (0051/0057): te same uprawnienia, stany i limit trzech prób.
create or replace function public.finish_ai_suggestion_job(target_job_id uuid, target_lease_token uuid, result text, failure_code text default null)
returns text language plpgsql security definer set search_path=pg_catalog,public as $$
declare job_row public.social_suggestion_jobs%rowtype;
declare next_state text;
declare outage boolean := coalesce(failure_code,'') in ('provider_model_busy','provider_model_unavailable','provider_unavailable','provider_network_error');
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if result not in ('retryable','failed') then raise exception 'Invalid job result' using errcode='22023'; end if;
  select * into job_row from public.social_suggestion_jobs where id=target_job_id and status='leased'
    and lease_token=target_lease_token for update;
  if not found then raise exception 'Suggestion job lease is no longer valid' using errcode='55000'; end if;
  next_state:=case when result='retryable' and job_row.attempts<3 then 'queued' else 'failed' end;
  update public.social_suggestion_jobs set status=next_state,lease_token=null,lease_expires_at=null,
    next_attempt_at=case when next_state='queued' then now()+make_interval(mins=>job_row.attempts*case when outage then 20 else 2 end) else next_attempt_at end,
    error_code=left(coalesce(failure_code,'provider_error'),80),completed_at=case when next_state='failed' then now() else null end
  where id=target_job_id;
  if next_state='failed' then
    update public.organization_social_settings set suggestions_last_run_at=now(),suggestions_last_error_code=left(coalesce(failure_code,'provider_error'),80)
    where organization_id=job_row.organization_id;
  end if;
  return next_state;
end
$$;
revoke all on function public.finish_ai_suggestion_job(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.finish_ai_suggestion_job(uuid,uuid,text,text) to service_role;
