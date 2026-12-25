begin;
set local search_path=public,extensions,pg_temp;
select plan(1);
select ok((select pg_get_constraintdef(oid) like '%reply_suggestion%'
  from pg_constraint where conrelid='public.ai_usage'::regclass and conname='ai_usage_operation_check'),
  'the AI ledger distinguishes Gmail reply suggestions');
select * from finish();
rollback;
