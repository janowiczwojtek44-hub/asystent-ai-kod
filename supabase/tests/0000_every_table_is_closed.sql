-- Nowa tabela bez zabezpieczeń nie przejdzie: firmy ma oddzielać baza, a nie sama aplikacja.
begin;
set local search_path=public,extensions,pg_temp;
select plan(4);

create function pg_temp.tables(kinds text[]) returns table(name text, id oid, closed boolean, options text[]) language sql as $$
  select n.nspname||'.'||c.relname, c.oid, c.relrowsecurity, c.reloptions from pg_class c join pg_namespace n on n.oid=c.relnamespace
  where n.nspname in ('public','asystent_private') and c.relkind::text=any(kinds)
$$;

select cmp_ok((select count(*) from pg_temp.tables('{r,p}')),'>=',60::bigint,'the check really sees the tables of the application');
select is_empty($$select name from pg_temp.tables('{r,p}') where not closed order by name$$,'every table has row level security');
select is_empty($$select name||' '||act from pg_temp.tables('{r,p,v,m}') cross join unnest(array['select','insert','update','delete']) act where has_table_privilege('anon',id,act) order by 1$$,
  'a visitor who is not signed in has no direct access to any table or view');
select is_empty($$select name from pg_temp.tables('{v,m}') where has_table_privilege('authenticated',id,'select') and not coalesce(options,'{}') && array['security_invoker=true','security_invoker=on','security_invoker=1'] order by name$$,
  'a view never shows more than the tables behind it');
select * from finish();
rollback;
