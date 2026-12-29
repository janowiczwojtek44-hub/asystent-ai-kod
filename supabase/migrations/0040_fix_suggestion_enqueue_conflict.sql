-- Avoid output-column ambiguity in the table-returning scheduler function.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.claim_due_ai_suggestion_jobs(integer)'::regprocedure);
  if position('on conflict on constraint social_suggestion_jobs_organization_id_scheduled_for_key' in current_definition) > 0 then
    return;
  end if;
  if position('on conflict (organization_id,scheduled_for)' in current_definition) = 0 then
    raise exception 'Unexpected claim_due_ai_suggestion_jobs enqueue clause; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    'on conflict (organization_id,scheduled_for)',
    'on conflict on constraint social_suggestion_jobs_organization_id_scheduled_for_key');
  execute repaired_definition;
end
$repair$;
