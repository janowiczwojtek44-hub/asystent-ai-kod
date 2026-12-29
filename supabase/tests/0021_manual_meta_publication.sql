begin;
set local search_path = public, extensions, pg_temp;
create temp table manual_meta_fixture (label text primary key, user_id uuid not null, organization_id uuid, post_id uuid not null default gen_random_uuid());
insert into manual_meta_fixture(label,user_id) values ('owner_a',gen_random_uuid()),('owner_b',gen_random_uuid());
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated',label||'-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from manual_meta_fixture;
update manual_meta_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
insert into public.social_posts(id,organization_id,body,platform,status,created_by)
select post_id,organization_id,'Approved Facebook copy','facebook','approved',user_id from manual_meta_fixture;
grant select, update on manual_meta_fixture to authenticated, service_role;

select set_config('request.jwt.claim.role','service_role',true);
set local role service_role;
select public.store_meta_connection(
  (select organization_id from manual_meta_fixture where label='owner_a'),
  (select user_id from manual_meta_fixture where label='owner_a'),
  'Page Owner','encrypted-placeholder',now()+interval '1 day',
  '[{"id":"12345","name":"Test Page","tasks":["CREATE_CONTENT"]}]'::jsonb
);
select public.select_meta_page(
  (select organization_id from manual_meta_fixture where label='owner_a'),
  (select user_id from manual_meta_fixture where label='owner_a'),'12345'
);
reset role;

select plan(7);
select ok(
  has_function_privilege('authenticated','public.begin_manual_meta_publication(uuid,uuid)','EXECUTE')
    and not has_function_privilege('anon','public.begin_manual_meta_publication(uuid,uuid)','EXECUTE'),
  'only signed-in members can start a manual publication'
);
select ok(
  has_function_privilege('service_role','public.finish_manual_meta_publication(uuid,text,text,text)','EXECUTE')
    and not has_function_privilege('authenticated','public.finish_manual_meta_publication(uuid,text,text,text)','EXECUTE'),
  'only the server can finalize publication status'
);
select set_config('request.jwt.claim.sub',(select user_id::text from manual_meta_fixture where label='owner_a'),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from manual_meta_fixture where label='owner_a'),'role','authenticated')::text,true);
set local role authenticated;
create temp table started_publication as
select * from public.begin_manual_meta_publication(
  (select organization_id from manual_meta_fixture where label='owner_a'),
  (select post_id from manual_meta_fixture where label='owner_a')
);
grant select on started_publication to authenticated;
select is((select platform from started_publication),'facebook','owner can initiate publication to a selected managed Facebook Page');
select is((select status from public.social_posts where id=(select post_id from manual_meta_fixture where label='owner_a')),'publishing','post is marked publishing before calling the external provider');
select is((select status from public.social_publications where id=(select publication_id from started_publication)),'publishing','the idempotency ledger records the in-flight attempt');
select throws_ok(
  format('select * from public.begin_manual_meta_publication(%L::uuid,%L::uuid)',
    (select organization_id from manual_meta_fixture where label='owner_a'),(select post_id from manual_meta_fixture where label='owner_a')),
  '55000',null,'a second click cannot publish the same active post twice'
);
select set_config('request.jwt.claim.sub',(select user_id::text from manual_meta_fixture where label='owner_b'),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from manual_meta_fixture where label='owner_b'),'role','authenticated')::text,true);
select throws_ok(
  format('select * from public.begin_manual_meta_publication(%L::uuid,%L::uuid)',
    (select organization_id from manual_meta_fixture where label='owner_a'),(select post_id from manual_meta_fixture where label='owner_a')),
  '42501',null,'another organization cannot start a publication for this post'
);
select * from finish();
rollback;
