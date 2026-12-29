begin;
set local search_path=public,extensions,pg_temp;

create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('staff_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','gaps-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.organization_members(organization_id,user_id,role) select (select organization_id from fx where label='owner_a'),user_id,'member' from fx where label='staff_a';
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
create function pg_temp.changed(statement text) returns int language plpgsql as $$
declare n int; begin execute statement; get diagnostics n = row_count; return n; end $$;

select plan(22);

-- Szkic AI i wersja człowieka
insert into public.inbox_cases(organization_id,channel,source_message_id,sender,subject,message_body,reply_status,reply_draft,ai_draft) values
 (pg_temp.org('owner_a'),'whatsapp','edited','A','','?','sent','Hej! Jasne, wpadaj.','Dzień dobry, zapraszamy.'),
 (pg_temp.org('owner_a'),'whatsapp','same','A','','?','sent','Dzień dobry, zapraszamy. ','Dzień dobry, zapraszamy.'),
 (pg_temp.org('owner_a'),'whatsapp','waiting','A','','?','suggested','Inna treść','Dzień dobry, zapraszamy.'),
 (pg_temp.org('owner_a'),'whatsapp','human','A','','?','sent','Napisał człowiek',null),
 (pg_temp.org('owner_b'),'whatsapp','other','B','','?','none',null,null);
select is((select array_agg(source_message_id) from public.inbox_cases where organization_id=pg_temp.org('owner_a') and reply_edited),array['edited'],'only a sent reply that a person changed counts as an edit');
select is(pg_temp.state('update public.inbox_cases set reply_edited=true'),'428C9','nobody can fake the edit flag');
select is(pg_temp.state(format('update public.inbox_cases set ai_draft=repeat(''x'',10001) where organization_id=%L',pg_temp.org('owner_a'))),'23514','the draft has the same limit as the reply');

-- Pytania bez odpowiedzi
insert into public.knowledge_gaps(organization_id,case_id,channel,question,details)
select organization_id,id,channel,'cena strzyżenia','Klient pyta o cenę' from public.inbox_cases where organization_id=pg_temp.org('owner_a') and source_message_id='edited';
insert into public.knowledge_gaps(organization_id,question) values(pg_temp.org('owner_b'),'czy jest parking');
select is(pg_temp.state(format('insert into public.knowledge_gaps(organization_id,case_id,question) select organization_id,id,''cena strzyżenia'' from public.inbox_cases where organization_id=%L and source_message_id=''edited''',pg_temp.org('owner_a'))),'23505','the same question counts once per message');
select is(pg_temp.state(format('insert into public.knowledge_gaps(organization_id,case_id,question) select %L,id,''cudza rozmowa'' from public.inbox_cases where source_message_id=''other''',pg_temp.org('owner_a'))),'23503','a question can not point at another company''s message');
select is(pg_temp.state(format('insert into public.knowledge_gaps(organization_id,question) values(%L,''  a '')',pg_temp.org('owner_a'))),'23514','an empty question is refused');
select is(pg_temp.state('update public.knowledge_gaps set status=''answered'''),'23514','a closed question always has the date it was closed');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.knowledge_gaps'::regclass),'row security is on and forced');

select pg_temp.act_as('staff_a');
set local role authenticated;
select is((select count(*)::int from public.knowledge_gaps),1,'an employee sees only the questions of their company');
select is(pg_temp.changed('update public.knowledge_gaps set status=''dismissed'',closed_at=now()'),0,'an employee does not close questions');
reset role;

select pg_temp.act_as('owner_a');
set local role authenticated;
select is((select array_agg(question) from public.knowledge_gaps),array['cena strzyżenia'],'the owner sees their questions');
select is(pg_temp.state(format('insert into public.knowledge_gaps(organization_id,question) values(%L,''z przeglądarki'')',pg_temp.org('owner_a'))),'42501','only the server records questions');
select is(pg_temp.state('delete from public.knowledge_gaps'),'42501','questions are not deleted from the browser');
select is(pg_temp.state('update public.knowledge_gaps set question=''podmiana'''),'42501','the wording can not be changed');
select is(pg_temp.changed('update public.knowledge_gaps set status=''answered'',closed_at=now()'),1,'the owner closes their question');
reset role;
select is((select status from public.knowledge_gaps where organization_id=pg_temp.org('owner_b')),'open','the other company is untouched');

select pg_temp.act_as('owner_b');
set local role authenticated;
select is((select array_agg(question) from public.knowledge_gaps),array['czy jest parking'],'another company sees only its own');
reset role;
set local role anon;
select is(pg_temp.state('select 1 from public.knowledge_gaps'),'42501','nothing without signing in');
reset role;

-- Usunięta wiadomość nie zabiera pytania, usunięta firma tak.
select is((select count(*)::int from information_schema.role_table_grants where table_schema='public' and table_name='knowledge_gaps' and grantee='service_role' and privilege_type='DELETE'),0,'the server does not delete questions either');
delete from public.inbox_case_history where case_id in (select id from public.inbox_cases where organization_id=pg_temp.org('owner_a'));
delete from public.inbox_cases where organization_id=pg_temp.org('owner_a') and source_message_id='edited';
select is((select case_id is null from public.knowledge_gaps where organization_id=pg_temp.org('owner_a')),true,'the question outlives its message');
select is((select organization_id from public.knowledge_gaps where question='cena strzyżenia'),pg_temp.org('owner_a'),'and stays with the company');
delete from public.inbox_cases where organization_id=pg_temp.org('owner_b');
delete from public.organizations where id=pg_temp.org('owner_b');
select is((select count(*)::int from public.knowledge_gaps where question='czy jest parking'),0,'deleting a company deletes its questions');

select * from finish();
rollback;
