begin;
set local search_path=public,extensions,pg_temp;
create temp table fx(label text primary key,user_id uuid not null,organization_id uuid);
insert into fx(label,user_id) values('owner_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','zrodla-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from fx;
update fx f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.inbox_cases(organization_id,channel,source_message_id,sender,message_body,reply_draft,ai_draft,reply_status,ai_sources)
select organization_id,'whatsapp','zrodla-1','Ola <+48600100200>','Ile kosztuje strzyżenie?','60 zł','60 zł','suggested','{"used":["ceny z profilu firmy"],"unsure":[]}' from fx where label='owner_a';
grant select on fx to authenticated;

select plan(7);
select is((select ai_sources->'used'->>0 from public.inbox_cases where source_message_id='zrodla-1'),'ceny z profilu firmy','the sources of a draft are stored');
select throws_ok($$update public.inbox_cases set ai_sources='["a"]' where source_message_id='zrodla-1'$$,'23514',null,'a list is refused');
select throws_ok($$update public.inbox_cases set ai_sources=jsonb_build_object('used',repeat('a',5000)) where source_message_id='zrodla-1'$$,'23514',null,'an oversized value is refused');
select lives_ok($$update public.inbox_cases set ai_sources=null where source_message_id='zrodla-1'$$,'a draft without sources is fine');
select ok(not has_table_privilege('anon','public.inbox_cases','select'),'visitors read nothing');

set local role authenticated;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from fx where label='owner_a'),'role','authenticated')::text,true);
select is((select count(ai_sources) + count(*) from public.inbox_cases where source_message_id='zrodla-1'),1::bigint,'the owner sees the message');
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id from fx where label='owner_b'),'role','authenticated')::text,true);
select is((select count(*) from public.inbox_cases where source_message_id='zrodla-1'),0::bigint,'another company sees nothing');
reset role;
select * from finish();
rollback;
