-- Admin-only, tenant-scoped rollup for the last 30 days.
do $preflight$
begin
  if to_regclass('public.ai_usage') is null
    or to_regclass('public.organization_members') is null then
    raise exception '0012 requires ai_usage and organization_members';
  end if;
  if to_regprocedure('public.get_ai_usage_summary(uuid)') is not null then
    raise exception 'get_ai_usage_summary already exists; reconcile migration history';
  end if;
end
$preflight$;

create function public.get_ai_usage_summary(target_organization_id uuid)
returns table (
  event_count bigint,
  succeeded_count bigint,
  failed_count bigint,
  input_tokens bigint,
  output_tokens bigint,
  priced_event_count bigint,
  estimated_cost_usd numeric
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare actor_role text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select membership.role into actor_role
  from public.organization_members as membership
  where membership.organization_id = target_organization_id
    and membership.user_id = auth.uid();

  if actor_role is null or actor_role not in ('owner', 'admin') then
    raise exception 'Owner or administrator required' using errcode = '42501';
  end if;

  return query
  select count(*)::bigint,
    count(*) filter (where usage.status = 'succeeded')::bigint,
    count(*) filter (where usage.status = 'failed')::bigint,
    coalesce(sum(usage.input_tokens), 0)::bigint,
    coalesce(sum(usage.output_tokens), 0)::bigint,
    count(usage.estimated_cost_usd)::bigint,
    sum(usage.estimated_cost_usd)
  from public.ai_usage as usage
  where usage.organization_id = target_organization_id
    and usage.created_at >= now() - interval '30 days';
end
$function$;

revoke all on function public.get_ai_usage_summary(uuid) from public, anon;
grant execute on function public.get_ai_usage_summary(uuid) to authenticated;
comment on function public.get_ai_usage_summary(uuid) is
  'Returns 30-day AI usage totals for an organization only to its owner/admin; cost sums include priced events only.';
