begin;
set local search_path = public, extensions, pg_temp;
select plan(6);
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.organization_whatsapp_accounts'::regclass), 'WhatsApp account metadata keeps forced RLS');
select ok(exists(select 1 from pg_policies where schemaname='public' and tablename='organization_whatsapp_accounts' and policyname='organization_whatsapp_accounts_admin_read'), 'WhatsApp metadata is restricted to organization administrators');
select ok(pg_get_constraintdef(oid) like '%microsoft_outlook%' and pg_get_constraintdef(oid) like '%whatsapp%', 'Outlook and WhatsApp are allowed integration providers') from pg_constraint where conrelid='public.organization_integrations'::regclass and conname='organization_integrations_provider_check';
select ok(pg_get_constraintdef(oid) like '%instagram_dm%' and pg_get_constraintdef(oid) like '%outlook%', 'knowledge can target new inbox channels') from pg_constraint where conrelid='public.organization_ai_knowledge'::regclass and conname='organization_ai_knowledge_applies_to_check';
select ok(pg_get_constraintdef(oid) like '%received%' and pg_get_constraintdef(oid) like '%reply_sent%', 'inbox history can record received messages')
  from pg_constraint where conrelid='public.inbox_case_history'::regclass and conname='inbox_case_history_event_type_check';
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.inbox_cases'::regclass), 'message body fields remain protected by forced tenant RLS');
select * from finish();
rollback;
