-- Qualify the array column separately from the PL/pgSQL channel loop variable.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.create_social_posts_for_platforms(uuid,text,text[],text)'::regprocedure);
  if position('count(distinct u.platform_value)' in current_definition) > 0 then return; end if;
  if position('count(distinct channel)' in current_definition) = 0 then
    raise exception 'Unexpected create_social_posts_for_platforms distinct check; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    '(select count(distinct channel) from unnest(target_platforms) as u(channel))',
    '(select count(distinct u.platform_value) from unnest(target_platforms) as u(platform_value))');
  execute repaired_definition;
end
$repair$;
