begin;
set local search_path = public, extensions, pg_temp;
select plan(4);
select ok(pg_get_constraintdef(oid) like '%inbox_classification%', 'AI operation allow-list includes inbox classification')
  from pg_constraint where conrelid='public.ai_usage'::regclass and conname='ai_usage_operation_check';
select ok(pg_get_constraintdef(oid) like '%inbox_classification%', 'AI feature allow-list includes inbox classification')
  from pg_constraint where conrelid='public.ai_usage'::regclass and conname='ai_usage_feature_check';
select throws_ok($$insert into public.ai_usage(organization_id,user_id,operation,model,input_tokens,output_tokens,status,feature) values (gen_random_uuid(),gen_random_uuid(),'unsupported','model',0,0,'succeeded','inbox_classification')$$,
  '23514',null,'the new operation still respects the usage allow-list and tenant foreign keys');
select ok((select relforcerowsecurity from pg_class where oid='public.inbox_case_history'::regclass),'case history retains forced RLS');
select * from finish();
rollback;
