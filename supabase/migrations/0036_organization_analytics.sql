-- Tenant-scoped analytics rollups and truthful AI token/cost availability.
do $preflight$
begin
  if to_regclass('public.social_posts') is null
    or to_regclass('public.social_publications') is null
    or to_regclass('public.ai_usage') is null
    or to_regclass('public.organization_members') is null
    or to_regprocedure('public.check_organization_access(uuid)') is null then
    raise exception '0036 requires social, AI usage and organization access migrations';
  end if;
  if to_regprocedure('public.get_organization_analytics(uuid,timestamptz,timestamptz,text,text)') is not null then
    raise exception 'get_organization_analytics already exists; reconcile migration history';
  end if;
end
$preflight$;

alter table public.ai_usage
  add column feature text not null default 'unclassified'
    check (feature in ('content_generation','social_post_revision','autoreklama_generation','autoreklama_revision','gmail_reply_suggestion','scheduled_social_suggestion','unclassified')),
  add column input_tokens_available boolean not null default false,
  add column output_tokens_available boolean not null default false;

create function public.get_organization_analytics(
  target_organization_id uuid,
  range_start timestamptz,
  range_end timestamptz,
  target_platform text default null,
  target_feature text default null
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, pg_temp
as $function$
declare actor_role text;
declare result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select membership.role into actor_role
  from public.organization_members membership
  where membership.organization_id = target_organization_id
    and membership.user_id = auth.uid();
  if actor_role is null or actor_role not in ('owner','admin') then
    raise exception 'Owner or administrator required' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.check_organization_access(target_organization_id) access_row
    where access_row.allowed is true
  ) then
    raise exception 'Organization access is restricted' using errcode = '42501';
  end if;
  if range_start is null or range_end is null or range_end <= range_start
    or range_end - range_start > interval '367 days' then
    raise exception 'Invalid analytics date range' using errcode = '22023';
  end if;
  if target_platform is not null and target_platform not in ('facebook','instagram','linkedin','google_business') then
    raise exception 'Invalid analytics platform' using errcode = '22023';
  end if;
  if target_feature is not null and target_feature not in ('content_generation','social_post_revision','autoreklama_generation','autoreklama_revision','gmail_reply_suggestion','scheduled_social_suggestion','unclassified') then
    raise exception 'Invalid analytics feature' using errcode = '22023';
  end if;

  select jsonb_build_object(
    'posts', jsonb_build_object(
      'total', count(*),
      'draft', count(*) filter (where p.status = 'draft'),
      'pending_approval', count(*) filter (where p.status = 'pending_approval'),
      'scheduled', count(*) filter (where p.status = 'scheduled'),
      'failed', count(*) filter (where p.status = 'failed'),
      'by_platform', coalesce((
        select jsonb_agg(jsonb_build_object('platform', p2.platform, 'count', p2.post_count,
          'published', p2.published_count, 'scheduled', p2.scheduled_count,
          'pending_approval', p2.pending_count, 'failed', p2.failed_count) order by p2.platform)
        from (
          select platform, count(*) post_count,
            count(*) filter (where status = 'published') published_count,
            count(*) filter (where status = 'scheduled') scheduled_count,
            count(*) filter (where status = 'pending_approval') pending_count,
            count(*) filter (where status = 'failed') failed_count
          from public.social_posts
          where organization_id = target_organization_id and created_at >= range_start and created_at < range_end
            and (target_platform is null or platform = target_platform)
          group by platform
        ) p2
      ), '[]'::jsonb)
    )
  ) into result
  from public.social_posts p
  where p.organization_id = target_organization_id and p.created_at >= range_start and p.created_at < range_end
    and (target_platform is null or p.platform = target_platform);

  result := result || jsonb_build_object(
    'publications', jsonb_build_object(
      'total', (select count(*) from public.social_publications publication
        where publication.organization_id = target_organization_id and publication.created_at >= range_start and publication.created_at < range_end
          and (target_platform is null or publication.platform = target_platform)),
      'published', (select count(*) from public.social_publications publication
        where publication.organization_id = target_organization_id and publication.created_at >= range_start and publication.created_at < range_end
          and publication.status = 'published' and (target_platform is null or publication.platform = target_platform)),
      'failed', (select count(*) from public.social_publications publication
        where publication.organization_id = target_organization_id and publication.created_at >= range_start and publication.created_at < range_end
          and publication.status = 'failed' and (target_platform is null or publication.platform = target_platform)),
      'by_platform', coalesce((
        select jsonb_agg(jsonb_build_object('platform', publication.platform, 'total', publication.total,
          'published', publication.published, 'failed', publication.failed) order by publication.platform)
        from (
          select platform, count(*) total,
            count(*) filter (where status = 'published') published,
            count(*) filter (where status = 'failed') failed
          from public.social_publications
          where organization_id = target_organization_id and created_at >= range_start and created_at < range_end
            and (target_platform is null or platform = target_platform)
          group by platform
        ) publication
      ), '[]'::jsonb)
    ),
    'ai', jsonb_build_object(
      'requests', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and (target_feature is null or usage.feature = target_feature)),
      'succeeded', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.status = 'succeeded' and (target_feature is null or usage.feature = target_feature)),
      'failed', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.status = 'failed' and (target_feature is null or usage.feature = target_feature)),
      'input_tokens', (select sum(usage.input_tokens::bigint) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.input_tokens_available and (target_feature is null or usage.feature = target_feature)),
      'output_tokens', (select sum(usage.output_tokens::bigint) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.output_tokens_available and (target_feature is null or usage.feature = target_feature)),
      'fully_measured_token_requests', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.input_tokens_available and usage.output_tokens_available and (target_feature is null or usage.feature = target_feature)),
      'unknown_token_requests', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and (not usage.input_tokens_available or not usage.output_tokens_available) and (target_feature is null or usage.feature = target_feature)),
      'provider_reported_cost_usd', (select sum(usage.provider_cost_usd) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and (target_feature is null or usage.feature = target_feature)),
      'provider_priced_requests', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.provider_cost_usd is not null and (target_feature is null or usage.feature = target_feature)),
      'estimated_cost_usd', (select sum(usage.estimated_cost_usd) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and (target_feature is null or usage.feature = target_feature)),
      'estimated_cost_requests', (select count(*) from public.ai_usage usage
        where usage.organization_id = target_organization_id and usage.created_at >= range_start and usage.created_at < range_end
          and usage.estimated_cost_usd is not null and (target_feature is null or usage.feature = target_feature)),
      'by_feature', coalesce((
        select jsonb_agg(jsonb_build_object('feature', grouped.feature, 'requests', grouped.requests,
          'succeeded', grouped.succeeded, 'failed', grouped.failed,
          'measured_tokens', grouped.measured_tokens) order by grouped.feature)
        from (
          select feature, count(*) requests, count(*) filter (where status='succeeded') succeeded,
            count(*) filter (where status='failed') failed,
            coalesce(sum(input_tokens::bigint) filter (where input_tokens_available),0)
              + coalesce(sum(output_tokens::bigint) filter (where output_tokens_available),0) measured_tokens
          from public.ai_usage
          where organization_id = target_organization_id and created_at >= range_start and created_at < range_end
            and (target_feature is null or feature = target_feature)
          group by feature
        ) grouped
      ), '[]'::jsonb),
      'by_model', coalesce((
        select jsonb_agg(jsonb_build_object('provider', grouped.provider, 'model', grouped.model,
          'requests', grouped.requests, 'measured_tokens', grouped.measured_tokens) order by grouped.requests desc, grouped.model)
        from (
          select coalesce(provider, 'legacy') provider, model, count(*) requests,
            coalesce(sum(input_tokens::bigint) filter (where input_tokens_available),0)
              + coalesce(sum(output_tokens::bigint) filter (where output_tokens_available),0) measured_tokens
          from public.ai_usage
          where organization_id = target_organization_id and created_at >= range_start and created_at < range_end
            and (target_feature is null or feature = target_feature)
          group by provider, model
        ) grouped
      ), '[]'::jsonb)
    ),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('date', rollup.activity_date,
        'posts', rollup.posts, 'published', rollup.published,
        'scheduled', rollup.scheduled, 'pending_approval', rollup.pending_approval,
        'failed', rollup.failed, 'ai_requests', rollup.ai_requests,
        'measured_tokens', rollup.measured_tokens) order by rollup.activity_date)
      from (
        select days.activity_date::date activity_date,
          (select count(*) from public.social_posts p where p.organization_id = target_organization_id
            and p.created_at >= days.activity_date and p.created_at < days.activity_date + interval '1 day'
            and (target_platform is null or p.platform = target_platform)) posts,
          (select count(*) from public.social_publications publication where publication.organization_id = target_organization_id
            and publication.created_at >= days.activity_date and publication.created_at < days.activity_date + interval '1 day'
            and publication.status = 'published' and (target_platform is null or publication.platform = target_platform)) published,
          (select count(*) from public.social_posts p where p.organization_id = target_organization_id
            and p.created_at >= days.activity_date and p.created_at < days.activity_date + interval '1 day'
            and p.status = 'scheduled' and (target_platform is null or p.platform = target_platform)) scheduled,
          (select count(*) from public.social_posts p where p.organization_id = target_organization_id
            and p.created_at >= days.activity_date and p.created_at < days.activity_date + interval '1 day'
            and p.status = 'pending_approval' and (target_platform is null or p.platform = target_platform)) pending_approval,
          (select count(*) from public.social_posts p where p.organization_id = target_organization_id
            and p.created_at >= days.activity_date and p.created_at < days.activity_date + interval '1 day'
            and p.status = 'failed' and (target_platform is null or p.platform = target_platform)) failed,
          (select count(*) from public.ai_usage usage where usage.organization_id = target_organization_id
            and usage.created_at >= days.activity_date and usage.created_at < days.activity_date + interval '1 day'
            and (target_feature is null or usage.feature = target_feature)) ai_requests,
          (select coalesce(sum(usage.input_tokens::bigint) filter (where usage.input_tokens_available),0)
            + coalesce(sum(usage.output_tokens::bigint) filter (where usage.output_tokens_available),0)
            from public.ai_usage usage where usage.organization_id = target_organization_id
              and usage.created_at >= days.activity_date and usage.created_at < days.activity_date + interval '1 day'
              and (target_feature is null or usage.feature = target_feature)) measured_tokens
        from generate_series(range_start::date, (range_end - interval '1 microsecond')::date, interval '1 day') as days(activity_date)
      ) rollup
    ), '[]'::jsonb)
  );

  return result;
end
$function$;

revoke all on function public.get_organization_analytics(uuid,timestamptz,timestamptz,text,text) from public, anon, service_role;
grant execute on function public.get_organization_analytics(uuid,timestamptz,timestamptz,text,text) to authenticated;
comment on function public.get_organization_analytics(uuid,timestamptz,timestamptz,text,text) is
  'Returns tenant-scoped aggregate post and AI analytics to organization owners/admins; unknown provider token/cost data remains explicitly unknown.';
notify pgrst, 'reload schema';
