begin;
set local search_path=public,extensions,pg_temp;
select plan(2);
select ok((select count(*)=4 from pg_constraint
  where conname in ('organization_ai_limits_organization_id_fkey','organization_ai_limits_updated_by_fkey',
    'ai_usage_reservations_organization_id_fkey','ai_usage_reservations_user_id_fkey') and confdeltype='r'),
  'AI quota foreign keys restrict deletes instead of cascading');
select ok((select relrowsecurity and relforcerowsecurity from pg_class where oid='public.ai_usage_reservations'::regclass)
  and (select relrowsecurity and relforcerowsecurity from pg_class where oid='public.organization_ai_limits'::regclass),
  'AI quota tables retain enabled and forced row-level security');
select * from finish();
rollback;
