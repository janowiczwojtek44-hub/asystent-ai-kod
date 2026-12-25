-- Recurring AI post proposals use the existing social cron worker. Proposals
-- remain pending user approval and never enter the publication queue directly.
do $preflight$
begin
  if to_regclass('public.organization_social_settings') is null
    or to_regclass('public.social_posts') is null
    or to_regclass('public.social_post_versions') is null
    or to_regclass('public.ai_usage_reservations') is null
    or to_regprocedure('public.system_admin_resolve_feature_access(uuid,uuid,text)') is null then
    raise exception '0038 requires social settings, posts and AI limit migrations';
  end if;
  if not exists(select 1 from information_schema.columns where table_schema='public' and table_name='ai_usage' and column_name='input_tokens_available')
    or not exists(select 1 from information_schema.columns where table_schema='public' and table_name='ai_usage' and column_name='feature') then
    raise exception '0038 requires analytics migration 0036';
  end if;
  if to_regclass('public.social_suggestion_jobs') is not null
    or exists(select 1 from information_schema.columns where table_schema='public' and table_name='social_posts' and column_name='suggestion_job_id') then
    raise exception '0038 objects already exist; reconcile before applying';
  end if;
end
$preflight$;

alter table public.organization_social_settings
  add column suggestions_enabled boolean not null default false,
  add column suggestions_interval_days smallint not null default 7 check (suggestions_interval_days between 1 and 30),
  add column suggestions_generation_time time not null default '09:00',
  add column suggestions_timezone text not null default 'Europe/Warsaw' check (char_length(suggestions_timezone) between 1 and 80),
  add column suggestions_platforms text[] not null default '{facebook,instagram}' check (
    cardinality(suggestions_platforms) between 1 and 4 and
    suggestions_platforms <@ array['facebook','instagram','linkedin','google_business']::text[]
  ),
  add column suggestions_per_platform smallint not null default 1 check (suggestions_per_platform between 1 and 5),
  add column suggestions_next_run_at timestamptz,
  add column suggestions_last_run_at timestamptz,
  add column suggestions_last_error_code text check (suggestions_last_error_code is null or char_length(suggestions_last_error_code) <= 80),
  add column suggestions_updated_by uuid references auth.users(id) on delete set null;

alter table public.social_posts
  add column suggestion_job_id uuid,
  add column suggestion_index smallint check (suggestion_index is null or suggestion_index between 1 and 5),
  add column suggestion_style text check (suggestion_style is null or suggestion_style in
    ('educational','fact','offer','customer_story','service_showcase','engagement_question','announcement','promotion','guide','behind_scenes','seasonal'));
create unique index social_posts_suggestion_idempotency_idx
  on public.social_posts(suggestion_job_id,platform,suggestion_index)
  where suggestion_job_id is not null;

create table public.social_suggestion_jobs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  actor_user_id uuid references auth.users(id) on delete set null,
  scheduled_for timestamptz not null,
  platforms text[] not null check (cardinality(platforms) between 1 and 4 and platforms <@ array['facebook','instagram','linkedin','google_business']::text[]),
  suggestions_per_platform smallint not null check (suggestions_per_platform between 1 and 5),
  status text not null default 'queued' check (status in ('queued','leased','succeeded','failed')),
  attempts smallint not null default 0 check (attempts between 0 and 3),
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_expires_at timestamptz,
  error_code text check (error_code is null or char_length(error_code) <= 80),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (organization_id,scheduled_for),
  unique (organization_id,id),
  check ((status='leased') = (lease_token is not null and lease_expires_at is not null)),
  check ((status in ('succeeded','failed')) = (completed_at is not null))
);
alter table public.social_posts add constraint social_posts_suggestion_job_tenant_fk
  foreign key (organization_id,suggestion_job_id) references public.social_suggestion_jobs(organization_id,id) on delete restrict;
create index social_suggestion_jobs_due_idx on public.social_suggestion_jobs(next_attempt_at,scheduled_for,created_at) where status='queued';
create index social_suggestion_jobs_lease_idx on public.social_suggestion_jobs(lease_expires_at) where status='leased';

alter table public.social_suggestion_jobs enable row level security;
alter table public.social_suggestion_jobs force row level security;
revoke all on public.social_suggestion_jobs from public,anon,authenticated,service_role;
grant select,insert,update on public.social_suggestion_jobs to service_role;

create function public.claim_due_ai_suggestion_jobs(batch_size integer default 2)
returns table(job_id uuid,organization_id uuid,actor_user_id uuid,scheduled_for timestamptz,platforms text[],suggestions_per_platform smallint,lease_token uuid,attempt_number smallint)
language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $function$
declare due_schedule record;
declare next_local timestamp;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if batch_size not between 1 and 10 then raise exception 'Invalid batch size' using errcode='22023'; end if;

  update public.social_suggestion_jobs j set status='failed',lease_token=null,lease_expires_at=null,
    error_code='lease_expired',completed_at=now()
  where j.status='leased' and j.lease_expires_at<=now();

  for due_schedule in
    select s.organization_id,s.suggestions_next_run_at,s.suggestions_interval_days,s.suggestions_generation_time,
      s.suggestions_timezone,s.suggestions_platforms,s.suggestions_per_platform,s.suggestions_updated_by
    from public.organization_social_settings s
    where s.suggestions_enabled and s.suggestions_next_run_at is not null and s.suggestions_next_run_at<=now()
    order by s.suggestions_next_run_at
    for update skip locked limit 10
  loop
    if not exists(select 1 from pg_timezone_names z where z.name=due_schedule.suggestions_timezone) then
      update public.organization_social_settings as settings set suggestions_enabled=false,suggestions_last_error_code='invalid_timezone',updated_at=now()
        where settings.organization_id=due_schedule.organization_id;
      continue;
    end if;
    insert into public.social_suggestion_jobs(organization_id,actor_user_id,scheduled_for,platforms,suggestions_per_platform)
    select due_schedule.organization_id,due_schedule.suggestions_updated_by,due_schedule.suggestions_next_run_at,
      due_schedule.suggestions_platforms,due_schedule.suggestions_per_platform
    where exists(select 1 from public.organization_members m where m.organization_id=due_schedule.organization_id
      and m.user_id=due_schedule.suggestions_updated_by and m.role in ('owner','admin'))
    on conflict on constraint social_suggestion_jobs_organization_id_scheduled_for_key do nothing;

    next_local := ((now() at time zone due_schedule.suggestions_timezone)::date + due_schedule.suggestions_interval_days)
      + due_schedule.suggestions_generation_time;
    while (next_local at time zone due_schedule.suggestions_timezone) <= now() loop
      next_local := next_local + make_interval(days => due_schedule.suggestions_interval_days);
    end loop;
    update public.organization_social_settings as settings
    set suggestions_next_run_at=next_local at time zone due_schedule.suggestions_timezone,
      suggestions_last_error_code=null,updated_at=now()
    where settings.organization_id=due_schedule.organization_id;
  end loop;

  return query
  with candidate as (
    select j.id from public.social_suggestion_jobs j
    where j.status='queued' and j.next_attempt_at<=now()
    order by j.scheduled_for,j.created_at
    for update skip locked limit batch_size
  ), claimed as (
    update public.social_suggestion_jobs j set status='leased',attempts=j.attempts+1,
      lease_token=gen_random_uuid(),lease_expires_at=now()+interval '5 minutes'
    from candidate c where j.id=c.id
    returning j.id,j.organization_id,j.actor_user_id,j.scheduled_for,j.platforms,j.suggestions_per_platform,j.lease_token,j.attempts
  )
  select c.id,c.organization_id,c.actor_user_id,c.scheduled_for,c.platforms,c.suggestions_per_platform,c.lease_token,c.attempts
  from claimed c;
end
$function$;
revoke all on function public.claim_due_ai_suggestion_jobs(integer) from public,anon,authenticated;
grant execute on function public.claim_due_ai_suggestion_jobs(integer) to service_role;

create function public.reserve_scheduled_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer,target_model text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare organization_limits public.organization_ai_limits%rowtype;
declare user_limits public.user_ai_limits%rowtype;
declare month_start timestamptz:=date_trunc('month',now());
declare day_start timestamptz:=date_trunc('day',now());
declare used_requests bigint; declare used_tokens bigint; declare active_requests bigint; declare active_tokens bigint;
declare user_requests bigint; declare user_tokens bigint; declare user_active_requests bigint; declare user_active_tokens bigint;
declare reservation_id uuid;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if reserved_tokens is null or reserved_tokens not between 1 and 50000 or target_model not like 'byok:openrouter:%' then
    raise exception 'Invalid BYOK reservation' using errcode='22023';
  end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id
      and m.user_id=actor_user_id and m.role in ('owner','admin'))
    or public.system_admin_resolve_feature_access(target_organization_id,actor_user_id,'ai_generation') is not true then
    raise exception 'Active AI-enabled organization administrator required' using errcode='42501';
  end if;

  insert into public.organization_ai_limits(organization_id) values(target_organization_id) on conflict do nothing;
  select * into organization_limits from public.organization_ai_limits where organization_id=target_organization_id for update;
  insert into public.user_ai_limits(organization_id,user_id,updated_by) values(target_organization_id,actor_user_id,actor_user_id) on conflict do nothing;
  select * into user_limits from public.user_ai_limits where organization_id=target_organization_id and user_id=actor_user_id
    and starts_at<=now() and (ends_at is null or ends_at>now()) for update;

  select count(*),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0)
  into used_requests,used_tokens from public.ai_usage u where u.organization_id=target_organization_id
    and u.created_at>=greatest(month_start,coalesce(organization_limits.usage_reset_at,'-infinity'::timestamptz),coalesce(organization_limits.package_starts_at,'-infinity'::timestamptz));
  select count(*),coalesce(sum(r.reserved_tokens),0) into active_requests,active_tokens
  from public.ai_usage_reservations r where r.organization_id=target_organization_id and r.status='pending' and r.expires_at>now();
  select count(*),coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0) into user_requests,user_tokens
  from public.ai_usage u where u.organization_id=target_organization_id and u.user_id=actor_user_id
    and u.created_at>=greatest(month_start,coalesce(user_limits.usage_reset_at,'-infinity'::timestamptz),coalesce(user_limits.starts_at,'-infinity'::timestamptz));
  select count(*),coalesce(sum(r.reserved_tokens),0) into user_active_requests,user_active_tokens
  from public.ai_usage_reservations r where r.organization_id=target_organization_id and r.user_id=actor_user_id
    and r.status='pending' and r.expires_at>now();

  if organization_limits.monthly_request_limit is not null and used_requests+active_requests>=organization_limits.monthly_request_limit
    or organization_limits.daily_request_limit is not null and (select count(*) from public.ai_usage u where u.organization_id=target_organization_id and u.created_at>=greatest(day_start,coalesce(organization_limits.usage_reset_at,'-infinity'::timestamptz)))+active_requests>=organization_limits.daily_request_limit
    or user_limits.monthly_request_limit is not null and user_requests+user_active_requests>=user_limits.monthly_request_limit
    or user_limits.daily_request_limit is not null and (select count(*) from public.ai_usage u where u.organization_id=target_organization_id and u.user_id=actor_user_id and u.created_at>=greatest(day_start,coalesce(user_limits.usage_reset_at,'-infinity'::timestamptz)))+user_active_requests>=user_limits.daily_request_limit then
    raise exception 'AI request limit reached' using errcode='54000';
  end if;
  if organization_limits.monthly_token_limit is not null and used_tokens+active_tokens+reserved_tokens>organization_limits.monthly_token_limit
    or organization_limits.daily_token_limit is not null and (select coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0) from public.ai_usage u where u.organization_id=target_organization_id and u.created_at>=greatest(day_start,coalesce(organization_limits.usage_reset_at,'-infinity'::timestamptz)))+active_tokens+reserved_tokens>organization_limits.daily_token_limit
    or user_limits.monthly_token_limit is not null and user_tokens+user_active_tokens+reserved_tokens>user_limits.monthly_token_limit
    or user_limits.daily_token_limit is not null and (select coalesce(sum(u.input_tokens::bigint+u.output_tokens::bigint),0) from public.ai_usage u where u.organization_id=target_organization_id and u.user_id=actor_user_id and u.created_at>=greatest(day_start,coalesce(user_limits.usage_reset_at,'-infinity'::timestamptz)))+user_active_tokens+reserved_tokens>user_limits.daily_token_limit then
    raise exception 'AI token limit reached' using errcode='54000';
  end if;

  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens,reserved_cost_usd)
  values(target_organization_id,actor_user_id,reserved_tokens,0) returning id into reservation_id;
  return reservation_id;
end
$function$;
revoke all on function public.reserve_scheduled_ai_usage(uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.reserve_scheduled_ai_usage(uuid,uuid,integer,text) to service_role;

create function public.finish_ai_suggestion_job(target_job_id uuid,target_lease_token uuid,result text,failure_code text default null)
returns text language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare job_row public.social_suggestion_jobs%rowtype;
declare next_state text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if result not in ('retryable','failed') then raise exception 'Invalid job result' using errcode='22023'; end if;
  select * into job_row from public.social_suggestion_jobs where id=target_job_id and status='leased'
    and lease_token=target_lease_token for update;
  if not found then raise exception 'Suggestion job lease is no longer valid' using errcode='55000'; end if;
  next_state:=case when result='retryable' and job_row.attempts<3 then 'queued' else 'failed' end;
  update public.social_suggestion_jobs set status=next_state,lease_token=null,lease_expires_at=null,
    next_attempt_at=case when next_state='queued' then now()+make_interval(mins=>job_row.attempts*2) else next_attempt_at end,
    error_code=left(coalesce(failure_code,'provider_error'),80),completed_at=case when next_state='failed' then now() else null end
  where id=target_job_id;
  if next_state='failed' then
    update public.organization_social_settings set suggestions_last_run_at=now(),suggestions_last_error_code=left(coalesce(failure_code,'provider_error'),80)
    where organization_id=job_row.organization_id;
  end if;
  return next_state;
end
$function$;
revoke all on function public.finish_ai_suggestion_job(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.finish_ai_suggestion_job(uuid,uuid,text,text) to service_role;

create function public.store_scheduled_ai_suggestions(
  target_job_id uuid,target_lease_token uuid,target_reservation_id uuid,suggestions jsonb,
  input_token_count integer,output_token_count integer,provider_cost numeric
) returns integer language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $function$
declare job_row public.social_suggestion_jobs%rowtype;
declare suggestion jsonb;
declare suggestion_body text;
declare suggestion_platform text;
declare suggestion_number smallint;
declare created_count integer:=0;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  select * into job_row from public.social_suggestion_jobs where id=target_job_id for update;
  if not found then raise exception 'Suggestion job not found' using errcode='P0002'; end if;
  if job_row.status='succeeded' then
    return (select count(*)::integer from public.social_posts where suggestion_job_id=target_job_id);
  end if;
  if job_row.status<>'leased' or job_row.lease_token is distinct from target_lease_token then
    raise exception 'Suggestion job lease is no longer valid' using errcode='55000';
  end if;
  if job_row.actor_user_id is null or not exists(select 1 from public.organization_members m where m.organization_id=job_row.organization_id
      and m.user_id=job_row.actor_user_id and m.role in ('owner','admin'))
    or public.system_admin_resolve_feature_access(job_row.organization_id,job_row.actor_user_id,'ai_generation') is not true then
    raise exception 'An AI-enabled organization administrator is required' using errcode='42501';
  end if;
  if jsonb_typeof(suggestions)<>'array' or jsonb_array_length(suggestions) not between 1 and cardinality(job_row.platforms)*job_row.suggestions_per_platform
    or input_token_count is not null and input_token_count<0 or output_token_count is not null and output_token_count<0
    or provider_cost is not null and provider_cost<0 then raise exception 'Invalid scheduled proposals' using errcode='22023'; end if;
  if not exists(select 1 from public.ai_usage_reservations r where r.id=target_reservation_id
      and r.organization_id=job_row.organization_id and r.user_id=job_row.actor_user_id and r.status='pending' and r.expires_at>now()) then
    raise exception 'AI reservation is unavailable' using errcode='55000';
  end if;

  for suggestion in select value from jsonb_array_elements(suggestions)
  loop
    suggestion_body:=btrim(coalesce(suggestion->>'body',''));
    suggestion_platform:=suggestion->>'platform';
    suggestion_number:=(suggestion->>'index')::smallint;
    if char_length(suggestion_body) not between 1 and 10000 or suggestion_platform<>all(job_row.platforms)
      or suggestion_number not between 1 and job_row.suggestions_per_platform then
      raise exception 'Invalid scheduled proposal item' using errcode='22023';
    end if;
    if suggestion->>'style' not in ('educational','fact','offer','customer_story','service_showcase','engagement_question','announcement','promotion','guide','behind_scenes','seasonal') then
      raise exception 'Invalid scheduled proposal style' using errcode='22023';
    end if;
    insert into public.social_posts(organization_id,body,platform,status,source,created_by,suggestion_job_id,suggestion_index,suggestion_style)
      values(job_row.organization_id,suggestion_body,suggestion_platform,'pending_approval','scheduled_ai',job_row.actor_user_id,target_job_id,suggestion_number,suggestion->>'style')
      on conflict do nothing;
    if found then
      created_count:=created_count+1;
      insert into public.social_post_versions(organization_id,post_id,body,platform,source,created_by)
        select p.organization_id,p.id,p.body,p.platform,'ai_generation',job_row.actor_user_id
        from public.social_posts p where p.organization_id=job_row.organization_id and p.suggestion_job_id=target_job_id
          and p.platform=suggestion_platform and p.suggestion_index=suggestion_number;
    end if;
  end loop;
  if created_count=0 and not exists(select 1 from public.social_posts where suggestion_job_id=target_job_id) then
    raise exception 'No scheduled proposals were stored' using errcode='55000';
  end if;
  update public.ai_usage_reservations set status='finished',finished_at=now()
    where id=target_reservation_id and status='pending';
  insert into public.ai_usage(organization_id,user_id,operation,feature,model,input_tokens,output_tokens,
    input_tokens_available,output_tokens_available,provider_cost_usd,estimated_cost_usd,status,provider)
  select job_row.organization_id,job_row.actor_user_id,'generation','scheduled_social_suggestion',p.model,
    coalesce(input_token_count,0),coalesce(output_token_count,0),input_token_count is not null,output_token_count is not null,
    provider_cost,null,'succeeded','openrouter'
  from public.organization_ai_providers p where p.organization_id=job_row.organization_id and p.provider='openrouter';
  update public.organization_ai_providers set last_used_at=now(),connection_status='connected',last_error_code=null
    where organization_id=job_row.organization_id and provider='openrouter';
  insert into public.ai_provider_audit(organization_id,actor_user_id,provider,action,model)
    select job_row.organization_id,job_row.actor_user_id,'openrouter','request_succeeded',model
    from public.organization_ai_providers where organization_id=job_row.organization_id and provider='openrouter';
  update public.social_suggestion_jobs set status='succeeded',lease_token=null,lease_expires_at=null,completed_at=now(),error_code=null
    where id=target_job_id;
  update public.organization_social_settings set suggestions_last_run_at=now(),suggestions_last_error_code=null
    where organization_id=job_row.organization_id;
  return created_count;
end
$function$;
revoke all on function public.store_scheduled_ai_suggestions(uuid,uuid,uuid,jsonb,integer,integer,numeric) from public,anon,authenticated;
grant execute on function public.store_scheduled_ai_suggestions(uuid,uuid,uuid,jsonb,integer,integer,numeric) to service_role;
notify pgrst,'reload schema';
