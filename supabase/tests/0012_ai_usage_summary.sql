-- Tenant authorization and aggregation checks for 0012.
begin;
set local search_path = public, extensions, pg_temp;

create temp table ai_summary_fixture (user_id uuid primary key, organization_id uuid);
insert into ai_summary_fixture values (gen_random_uuid(), null);
insert into auth.users (
  id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
select user_id, 'authenticated', 'authenticated', 'summary-' || user_id::text || '@test.invalid',
       '', now(), '{}'::jsonb, '{}'::jsonb, now(), now()
from ai_summary_fixture;
update ai_summary_fixture fixture
set organization_id = membership.organization_id
from public.organization_members membership
where membership.user_id = fixture.user_id;
grant select on ai_summary_fixture to authenticated;
insert into public.ai_usage(organization_id,user_id,operation,model,input_tokens,output_tokens,status,estimated_cost_usd)
select organization_id,user_id,'generation','test-model',12,8,'succeeded',null
from ai_summary_fixture;
insert into public.ai_usage(organization_id,user_id,operation,model,input_tokens,output_tokens,status,estimated_cost_usd)
select organization_id,user_id,'revision','test-model',5,3,'failed',0.02
from ai_summary_fixture;

select plan(6);
select ok(
  not has_function_privilege('anon', 'public.get_ai_usage_summary(uuid)', 'EXECUTE'),
  'anonymous users cannot read usage summaries'
);
select set_config('request.jwt.claim.sub', (select user_id::text from ai_summary_fixture), true);
select set_config('request.jwt.claims', jsonb_build_object('sub',(select user_id::text from ai_summary_fixture),'role','authenticated')::text, true);
set local role authenticated;
select is(
  (select event_count from public.get_ai_usage_summary((select organization_id from ai_summary_fixture))),
  2::bigint,
  'an organization owner receives the event count for its own usage'
);
select is(
  (select input_tokens + output_tokens from public.get_ai_usage_summary((select organization_id from ai_summary_fixture))),
  28::bigint,
  'token totals are aggregated across operations'
);
select is(
  (select estimated_cost_usd from public.get_ai_usage_summary((select organization_id from ai_summary_fixture))),
  0.02::numeric,
  'the cost rollup sums configured prices and ignores unknown costs'
);
reset role;
update public.organization_members set role = 'member'
where user_id = (select user_id from ai_summary_fixture);
set local role authenticated;
select throws_ok(
  format('select * from public.get_ai_usage_summary(%L::uuid)', (select organization_id from ai_summary_fixture)),
  '42501', 'Owner or administrator required',
  'ordinary members cannot read usage summaries'
);
select throws_ok(
  'select * from public.get_ai_usage_summary(gen_random_uuid())',
  '42501', 'Owner or administrator required',
  'a member cannot read another organization aggregate'
);
select * from finish();
rollback;
