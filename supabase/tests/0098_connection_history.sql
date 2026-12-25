begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','history-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select on fx to authenticated, service_role;
create function pg_temp.org(target text) returns uuid language sql as $$ select organization_id from fx where label=target $$;
create function pg_temp.act_as(target text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub',(select user_id::text from fx where label=target),true);
  perform set_config('request.jwt.claim.role','authenticated',true);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from fx where label=target),'role','authenticated')::text,true);
end $$;
create function pg_temp.state(statement text) returns text language plpgsql as $$
begin execute statement; return 'ok'; exception when others then return sqlstate; end $$;
create function pg_temp.as_server() returns void language plpgsql as $$
begin perform set_config('request.jwt.claim.role','service_role',true); perform set_config('request.jwt.claims','{"role":"service_role"}',true); end $$;

select plan(12);

select is((select count(*)::int from public.organization_connection_history where organization_id=pg_temp.org('owner_a')),0,'a new company has no past connections');

-- Prawdziwa ścieżka: zapis połączenia Facebooka i „Rozłącz”.
select pg_temp.as_server();
set local role service_role;
select public.store_meta_connection(pg_temp.org('owner_a'),(select user_id from fx where label='owner_a'),'Anna Test','zaszyfrowane',null,'[]'::jsonb);
reset role;
select is((select count(*)::int from public.organization_connection_history where organization_id=pg_temp.org('owner_a') and provider='meta'),1,'connecting Facebook is remembered');
select pg_temp.as_server();
set local role service_role;
select public.disconnect_meta(pg_temp.org('owner_a'),(select user_id from fx where label='owner_a'));
reset role;
select is((select count(*)::int from public.organization_integrations where organization_id=pg_temp.org('owner_a')),0,'disconnecting still removes the connection');
select is((select count(*)::int from asystent_private.integration_oauth_tokens where organization_id=pg_temp.org('owner_a')),0,'disconnecting still removes the token');
select is((select count(*)::int from public.organization_connection_history where organization_id=pg_temp.org('owner_a') and provider='meta'),1,'the company can connect again without the steps');

-- Połączenie, które nigdy nie zadziałało, nie jest pamiętane.
insert into public.organization_integrations(organization_id,provider,provider_account_name,provider_account_email,connected_at,connection_status)
values(pg_temp.org('owner_a'),'google_gmail','','a@test.invalid',now(),'reauthorization_required');
select is((select count(*)::int from public.organization_connection_history where organization_id=pg_temp.org('owner_a') and provider='google_gmail'),0,'a connection that never worked is not remembered');
update public.organization_integrations set connection_status='connected' where organization_id=pg_temp.org('owner_a') and provider='google_gmail';
select is((select count(*)::int from public.organization_connection_history where organization_id=pg_temp.org('owner_a') and provider='google_gmail'),1,'renewing a connection is remembered');
select is((select string_agg(column_name,',' order by column_name) from information_schema.columns where table_schema='public' and table_name='organization_connection_history'),'last_connected_at,organization_id,provider','no account names, addresses or tokens are kept');

select pg_temp.act_as('owner_a');
set local role authenticated;
select is((select count(*)::int from public.organization_connection_history),2,'the owner sees their own history');
select is(pg_temp.state(format('insert into public.organization_connection_history(organization_id,provider) values(%L,''whatsapp'')',pg_temp.org('owner_a'))),'42501','a customer cannot write the history');
select is(pg_temp.state('delete from public.organization_connection_history'),'42501','a customer cannot erase the history');
reset role;
select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select count(*)::int from public.organization_connection_history),0,'another company sees nothing');
reset role;

select * from finish();
rollback;
