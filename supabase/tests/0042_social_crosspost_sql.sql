begin;
set local search_path = public, extensions, pg_temp;
create temp table crosspost_fixture(user_id uuid primary key,organization_id uuid,post_ids uuid[]);
insert into crosspost_fixture values(gen_random_uuid(),null,null);
insert into auth.users(id,aud,role,email,encrypted_password,email_confirmed_at,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select user_id,'authenticated','authenticated','crosspost-'||user_id::text||'@test.invalid','',now(),'{}'::jsonb,'{}'::jsonb,now(),now() from crosspost_fixture;
update crosspost_fixture f set organization_id=m.organization_id from public.organization_members m where m.user_id=f.user_id;
grant select,update on crosspost_fixture to authenticated;
select plan(5);
select ok(has_function_privilege('authenticated','public.create_social_posts_for_platforms(uuid,text,text[],text)','EXECUTE'),
  'authenticated member can create multi-platform draft copies');
select ok(not has_function_privilege('anon','public.create_social_posts_for_platforms(uuid,text,text[],text)','EXECUTE'),
  'anonymous user cannot create multi-platform drafts');
select set_config('request.jwt.claim.sub',(select user_id::text from crosspost_fixture),true);
select set_config('request.jwt.claim.role','authenticated',true);
select set_config('request.jwt.claims',jsonb_build_object('sub',(select user_id::text from crosspost_fixture),'role','authenticated')::text,true);
set local role authenticated;
select is(cardinality(public.create_social_posts_for_platforms((select organization_id from crosspost_fixture),'One reviewed post copied to channels.',array['facebook','instagram']::text[],'manual')),2,
  'one action creates two independent posts');
select is((select count(*) from public.social_posts p,crosspost_fixture f where p.organization_id=f.organization_id and p.body='One reviewed post copied to channels.'),2::bigint,
  'both posts belong to the active tenant');
select is((select string_agg(platform,',' order by platform) from public.social_posts p,crosspost_fixture f where p.organization_id=f.organization_id and p.body='One reviewed post copied to channels.'),'facebook,instagram',
  'each selected channel has an independent publication status row');
select * from finish();
rollback;
