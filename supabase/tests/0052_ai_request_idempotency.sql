begin;
set local search_path=public,extensions,pg_temp;
select plan(8);
select ok(to_regclass('public.ai_request_idempotency') is not null,'durable AI request ledger exists');
select ok(exists(select 1 from pg_class where oid='public.ai_request_idempotency'::regclass and relrowsecurity and relforcerowsecurity),'AI request ledger forces RLS');
select ok(not has_table_privilege('authenticated','public.ai_request_idempotency','INSERT') and not has_table_privilege('anon','public.ai_request_idempotency','SELECT'),'browser roles cannot write or enumerate idempotency records');
select ok(to_regprocedure('public.begin_ai_request(uuid,uuid,text,uuid,text)') is not null,'authenticated begin RPC exists');
select ok(to_regprocedure('public.finish_ai_request(uuid,text,uuid,text)') is not null,'server finish RPC exists');
select ok(has_function_privilege('authenticated','public.begin_ai_request(uuid,uuid,text,uuid,text)','EXECUTE') and not has_function_privilege('anon','public.begin_ai_request(uuid,uuid,text,uuid,text)','EXECUTE'),'only authenticated sessions can begin requests');
select ok(has_function_privilege('service_role','public.finish_ai_request(uuid,text,uuid,text)','EXECUTE') and not has_function_privilege('authenticated','public.finish_ai_request(uuid,text,uuid,text)','EXECUTE'),'only server role can transition paid request state');
select ok(position('do nothing' in lower(pg_get_functiondef('public.begin_ai_request(uuid,uuid,text,uuid,text)'::regprocedure)))>0
  and position('Idempotency key reused with different request data' in pg_get_functiondef('public.begin_ai_request(uuid,uuid,text,uuid,text)'::regprocedure))>0,
  'replays are deduplicated and key reuse with altered request data is rejected');
select * from finish();
rollback;
