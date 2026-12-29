-- Repair the function definition already installed by migration 0038.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.claim_due_ai_suggestion_jobs(integer)'::regprocedure);
  if position('where settings.organization_id=due_schedule.organization_id' in current_definition) > 0 then
    return;
  end if;
  if position('where organization_id=due_schedule.organization_id' in current_definition) = 0 then
    raise exception 'Unexpected claim_due_ai_suggestion_jobs definition; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    'where organization_id=due_schedule.organization_id',
    'where settings.organization_id=due_schedule.organization_id');
  repaired_definition := replace(repaired_definition,
    'update public.organization_social_settings set suggestions_enabled=false',
    'update public.organization_social_settings as settings set suggestions_enabled=false');
  execute repaired_definition;
end
$repair$;
