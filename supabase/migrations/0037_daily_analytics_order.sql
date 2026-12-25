-- Repair the daily JSON aggregate order if 0036 was already applied with the
-- original draft alias. Fresh installs already have the corrected definition.
do $repair$
declare function_definition text;
begin
  if to_regprocedure('public.get_organization_analytics(uuid,timestamptz,timestamptz,text,text)') is null then
    raise exception '0037 requires public.get_organization_analytics';
  end if;

  function_definition := pg_get_functiondef(
    'public.get_organization_analytics(uuid,timestamptz,timestamptz,text,text)'::regprocedure
  );
  if position('order by rollup.day' in function_definition) > 0 then
    execute replace(function_definition, 'order by rollup.day', 'order by rollup.activity_date');
  elsif position('order by rollup.activity_date' in function_definition) = 0 then
    raise exception '0037 found an unexpected analytics function definition';
  end if;
end
$repair$;
