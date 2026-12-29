begin;
set local search_path=public,extensions,pg_temp;
create temp table knowledge_fixture(label text primary key,user_id uuid,organization_id uuid);
insert into knowledge_fixture values('owner',gen_random_uuid(),null),('other',gen_random_uuid(),null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','knowledge-'||label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from knowledge_fixture;
update knowledge_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select,insert on knowledge_fixture to authenticated;
create temp table inserted_knowledge(id uuid);
grant select,insert on inserted_knowledge to authenticated;
select plan(7);
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.organization_ai_knowledge'::regclass)
 and (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.organization_ai_knowledge_history'::regclass),
 'knowledge and audit tables enforce RLS');
select ok(not has_table_privilege('authenticated','public.organization_ai_knowledge','DELETE')
 and not has_table_privilege('authenticated','public.organization_ai_knowledge_history','INSERT'),
 'clients cannot hard-delete knowledge or forge its change history');
select set_config('request.jwt.claim.sub',(select user_id::text from knowledge_fixture where label='owner'),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from knowledge_fixture where label='owner'),'role','authenticated')::text,true);
set local role authenticated;
with added as (insert into public.organization_ai_knowledge(organization_id,title,content,applies_to,created_by)
  select organization_id,'Godziny','Poniedziałek–piątek 9–17',array['general'],user_id from knowledge_fixture where label='owner'
  returning id)
insert into inserted_knowledge select id from added;
select is((select count(*)::integer from public.organization_ai_knowledge where id=(select id from inserted_knowledge)),1,
 'organization owner can add their approved fact');
select is((select count(*)::integer from public.organization_ai_knowledge_history where knowledge_id=(select id from inserted_knowledge)),1,
 'new facts automatically receive an immutable audit snapshot');
select set_config('request.jwt.claim.sub',(select user_id::text from knowledge_fixture where label='other'),true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from knowledge_fixture where label='other'),'role','authenticated')::text,true);
select is((select count(*)::integer from public.organization_ai_knowledge where id=(select id from inserted_knowledge)),0,
 'a different organization cannot read this fact');
select is((select count(*)::integer from public.organization_ai_knowledge_history where knowledge_id=(select id from inserted_knowledge)),0,
 'a different organization cannot read its change history');
select lives_ok(format('update public.organization_ai_knowledge set is_active=false,archived_at=now(),updated_by=%L::uuid where id=%L::uuid',
  (select user_id from knowledge_fixture where label='other'),(select id from inserted_knowledge)),
 'cross-tenant archive attempt is filtered by RLS');
select * from finish();
rollback;
