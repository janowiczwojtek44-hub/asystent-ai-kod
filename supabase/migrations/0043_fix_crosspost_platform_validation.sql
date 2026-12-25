-- Correct the distinct-channel validation expression in migration 0042.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.create_social_posts_for_platforms(uuid,text,text[],text)'::regprocedure);
  if position('count(distinct channel)' in current_definition) > 0 then return; end if;
  -- The current 0042 definition already uses the final qualified alias.
  if position('count(distinct u.platform_value)' in current_definition) > 0 then return; end if;
  if position('count(distinct p)' in current_definition) = 0 then
    raise exception 'Unexpected create_social_posts_for_platforms validation; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    '(select count(distinct p) from unnest(target_platforms) p)',
    '(select count(distinct channel) from unnest(target_platforms) as u(channel))');
  execute repaired_definition;
end
$repair$;
