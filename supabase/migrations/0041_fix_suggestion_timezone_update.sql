-- Add the missing target alias to the next-run schedule update.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.claim_due_ai_suggestion_jobs(integer)'::regprocedure);
  if position('update public.organization_social_settings as settings' || chr(10) || '    set suggestions_next_run_at=' in current_definition) > 0 then
    return;
  end if;
  if position('update public.organization_social_settings' || chr(10) || '    set suggestions_next_run_at=' in current_definition) = 0 then
    raise exception 'Unexpected claim_due_ai_suggestion_jobs next-run update; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    'update public.organization_social_settings' || chr(10) || '    set suggestions_next_run_at=',
    'update public.organization_social_settings as settings' || chr(10) || '    set suggestions_next_run_at=');
  execute repaired_definition;
end
$repair$;
