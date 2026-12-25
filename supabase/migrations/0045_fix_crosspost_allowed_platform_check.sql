-- Accept only arrays contained in the supported platform set.
do $repair$
declare current_definition text;
declare repaired_definition text;
begin
  current_definition := pg_get_functiondef('public.create_social_posts_for_platforms(uuid,text,text[],text)'::regprocedure);
  if position('or not target_platforms <@ array[' in current_definition) > 0 then return; end if;
  -- 0042 may already contain the logically equivalent parenthesized form.
  if position('or not (target_platforms <@ array[' in current_definition) > 0 then return; end if;
  if position('or target_platforms <@ array[' in current_definition) = 0 then
    raise exception 'Unexpected create_social_posts_for_platforms allow-list; refusing to alter it';
  end if;
  repaired_definition := replace(current_definition,
    'or target_platforms <@ array[',
    'or not target_platforms <@ array[');
  execute repaired_definition;
end
$repair$;
