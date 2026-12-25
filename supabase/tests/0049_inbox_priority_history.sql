begin;
set local search_path = public, extensions, pg_temp;
select plan(2);
select ok(pg_get_constraintdef(oid) like '%priority_changed%', 'history can record a manual priority change')
  from pg_constraint where conrelid='public.inbox_case_history'::regclass and conname='inbox_case_history_event_type_check';
select ok((select relforcerowsecurity from pg_class where oid='public.inbox_case_history'::regclass),'history remains protected by forced tenant RLS');
select * from finish();
rollback;
