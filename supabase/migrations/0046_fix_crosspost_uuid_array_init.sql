-- Initialize the result array with an explicitly typed empty UUID array.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.create_social_posts_for_platforms(uuid,text,text[],text)'::regprocedure);
  if position('created_ids uuid[] := array[]::uuid[]' in current_definition) > 0 then return; end if;
  if position('created_ids uuid[] := ''{}''' in current_definition) = 0 then
    raise exception 'Unexpected create_social_posts_for_platforms result initialization; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    'created_ids uuid[] := ''{}''',
    'created_ids uuid[] := array[]::uuid[]');
  execute repaired_definition;
end
$repair$;
