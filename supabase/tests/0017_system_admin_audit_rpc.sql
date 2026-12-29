-- The audit ledger can be read only through the system-admin checked RPC.
begin;
set local search_path = public, extensions, pg_temp;
select plan(3);
select ok(
  has_function_privilege('service_role', 'public.get_system_admin_audit(uuid,integer)', 'EXECUTE'),
  'service role can call the guarded audit RPC'
);
select ok(
  not has_function_privilege('authenticated', 'public.get_system_admin_audit(uuid,integer)', 'EXECUTE')
    and not has_function_privilege('anon', 'public.get_system_admin_audit(uuid,integer)', 'EXECUTE'),
  'client roles cannot call the system admin audit RPC'
);
select ok(
  not has_table_privilege('service_role', 'public.system_admin_audit', 'SELECT')
    and not has_table_privilege('authenticated', 'public.system_admin_audit', 'SELECT'),
  'audit table rows are not directly selectable'
);
select * from finish();
rollback;
