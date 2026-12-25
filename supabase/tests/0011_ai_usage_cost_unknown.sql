-- Regression checks for 0011; fixtures are transactional and always rolled back.
begin;
set local search_path = public, extensions, pg_temp;

create temp table ai_usage_fixture (user_id uuid primary key, organization_id uuid);
insert into ai_usage_fixture values (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'usage-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from ai_usage_fixture;
update ai_usage_fixture fixture
set organization_id = membership.organization_id
from public.organization_members membership
where membership.user_id = fixture.user_id;

select plan(3);
select ok(
  (select is_nullable = 'YES' from information_schema.columns
   where table_schema = 'public' and table_name = 'ai_usage' and column_name = 'estimated_cost_usd'),
  'unknown AI provider pricing is represented by NULL rather than a false zero'
);
select lives_ok(
  format('insert into public.ai_usage(organization_id,user_id,operation,model,status,estimated_cost_usd) values (%L::uuid,%L::uuid,%L,%L,%L,null)',
    (select organization_id from ai_usage_fixture), (select user_id from ai_usage_fixture), 'generation', 'test-model', 'succeeded'),
  'usage events can be recorded before a price table is configured'
);
select ok(
  not has_table_privilege('authenticated', 'public.ai_usage', 'INSERT'),
  'authenticated clients cannot forge usage events'
);
select * from finish();
rollback;
