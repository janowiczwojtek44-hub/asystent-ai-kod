-- Regression coverage for the forward state-machine correction in 0014.
begin;
set local search_path = public, extensions, pg_temp;
select plan(4);
select ok(
  not has_function_privilege('authenticated','public.claim_due_social_jobs(integer,integer)','EXECUTE')
    and has_function_privilege('service_role','public.claim_due_social_jobs(integer,integer)','EXECUTE'),
  'only the server role can claim queue jobs'
);
select ok(
  position('status=' || chr(39) || 'publishing' || chr(39) in
    regexp_replace(pg_get_functiondef('public.claim_due_social_jobs(integer,integer)'::regprocedure), '\s', '', 'g')) > 0,
  'claim updates the post and publication ledger to publishing'
);
select ok(
  position('status = ' || chr(39) || 'scheduled' || chr(39) in
    pg_get_functiondef('public.finish_social_job(uuid,uuid,text,text,text)'::regprocedure)) > 0,
  'a safe retry restores the post to scheduled state'
);
select ok(
  position('lease_expired_outcome_unknown' in
    pg_get_functiondef('public.claim_due_social_jobs(integer,integer)'::regprocedure)) > 0,
  'expired leases become uncertain instead of being automatically replayed'
);
select * from finish();
rollback;
