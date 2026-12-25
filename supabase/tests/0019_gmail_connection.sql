begin;
set local search_path = public, extensions, pg_temp;
select plan(4);
select ok(
  exists (select 1 from pg_constraint where conrelid = 'public.organization_integrations'::regclass
    and conname = 'organization_integrations_provider_check'
    and pg_get_constraintdef(oid) like '%google_gmail%'),
  'Gmail is an allowed organization integration provider'
);
select ok(
  has_function_privilege('service_role','public.store_google_gmail_tokens(uuid,uuid,text,text,timestamptz)','EXECUTE')
    and not has_function_privilege('authenticated','public.store_google_gmail_tokens(uuid,uuid,text,text,timestamptz)','EXECUTE'),
  'only the server role can store Gmail tokens'
);
select ok(
  has_function_privilege('service_role','public.get_google_gmail_token_bundle(uuid,uuid)','EXECUTE')
    and not has_function_privilege('authenticated','public.get_google_gmail_token_bundle(uuid,uuid)','EXECUTE'),
  'only the server role can retrieve Gmail token bundles'
);
select ok(
  has_function_privilege('service_role','public.disconnect_google_gmail(uuid,uuid)','EXECUTE')
    and not has_function_privilege('anon','public.disconnect_google_gmail(uuid,uuid)','EXECUTE'),
  'Gmail disconnection is server-only'
);
select * from finish();
rollback;
