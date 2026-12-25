-- Multi-provider customer-owned AI keys, task routing, explicit cost consent,
-- and technical concurrency protection. This migration is additive and local
-- until separately reviewed for a hosted environment.
do $preflight$
begin
  if to_regclass('public.organization_ai_providers') is null
    or to_regclass('public.ai_provider_controls') is null
    or to_regclass('public.ai_usage') is null
    or to_regclass('public.ai_usage_reservations') is null
    or to_regprocedure('public.reserve_ai_usage(uuid,uuid,integer,text)') is null
    or to_regprocedure('public.reserve_scheduled_ai_usage(uuid,uuid,integer,text)') is null then
    raise exception '0051 requires BYOK, usage reservation and scheduled suggestion migrations';
  end if;
end
$preflight$;

alter table public.ai_provider_controls drop constraint if exists ai_provider_controls_provider_check;
alter table public.ai_provider_controls add constraint ai_provider_controls_provider_check
  check (provider in ('openai','anthropic','gemini','mistral','deepseek','xai','openrouter'));
insert into public.ai_provider_controls(provider,enabled,experimental)
values ('openai',true,false),('anthropic',true,false),('gemini',true,false),('mistral',true,false),
       ('deepseek',true,false),('xai',true,false)
on conflict (provider) do nothing;

alter table public.organization_ai_providers
  add column cost_consent_at timestamptz;

-- Record revocation separately from deleting the credential.
alter table public.ai_provider_audit drop constraint if exists ai_provider_audit_action_check;
alter table public.ai_provider_audit add constraint ai_provider_audit_action_check
  check (action in ('connected','key_changed','tested','disconnected','consent_revoked','request_succeeded','request_failed'));

alter table public.ai_usage drop constraint if exists ai_usage_provider_check;
alter table public.ai_usage add constraint ai_usage_provider_check
  check (provider is null or provider in ('openai','anthropic','gemini','mistral','deepseek','xai','openrouter'));

create table public.organization_ai_task_models (
  organization_id uuid not null,
  task_key text not null check (task_key in ('post_generation','ad_copy','message_reply','comment_analysis')),
  provider text not null,
  model text not null check (char_length(model) between 1 and 180),
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id) on delete restrict,
  primary key (organization_id,task_key),
  foreign key (organization_id,provider) references public.organization_ai_providers(organization_id,provider) on delete cascade
);
create index organization_ai_task_models_provider_idx on public.organization_ai_task_models(organization_id,provider);

-- Existing OpenRouter settings continue to select the prior model for every
-- task. The new per-provider cost acknowledgement remains NULL by design, so
-- the owner/admin must explicitly accept provider billing before first use.
insert into public.organization_ai_task_models(organization_id,task_key,provider,model,updated_by)
select p.organization_id,t.task_key,p.provider,p.model,p.updated_by
from public.organization_ai_providers p
cross join (values ('post_generation'),('ad_copy'),('message_reply'),('comment_analysis')) as t(task_key)
where p.provider='openrouter'
on conflict (organization_id,task_key) do nothing;

alter table public.organization_ai_task_models enable row level security;
alter table public.organization_ai_task_models force row level security;
revoke all on public.organization_ai_task_models from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.organization_ai_task_models to service_role;
comment on table public.organization_ai_task_models is 'Server-managed tenant-scoped provider/model selection for each AI task.';
comment on column public.organization_ai_providers.cost_consent_at is 'Explicit organization owner/admin acknowledgement that provider API usage may be billed directly by that provider.';

-- BYOK access uses tenant membership, account/org status, and package/user
-- entitlements, but deliberately does not consult the platform-wide AI toggle.
create or replace function public.byok_ai_feature_access(target_organization_id uuid,target_user_id uuid)
returns boolean language plpgsql stable security definer set search_path=pg_catalog,public,auth
as $function$
declare
  has_user_override boolean;
  user_enabled boolean;
  has_org_entitlement boolean;
  org_enabled boolean;
begin
  -- reserve_ai_usage is invoked under the authenticated JWT role. Keep the
  -- helper private, but allow that trusted caller only for its own member id.
  if auth.role() is distinct from 'service_role'
    and (auth.role() is distinct from 'authenticated' or auth.uid() is distinct from target_user_id) then
    raise exception 'Server role required' using errcode='42501';
  end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=target_user_id)
    or exists(select 1 from auth.users u where u.id=target_user_id and u.banned_until>now())
    or not asystent_private.organization_access_is_enabled(target_organization_id) then return false; end if;
  select true,e.enabled into has_user_override,user_enabled from public.user_feature_overrides e
    where e.organization_id=target_organization_id and e.user_id=target_user_id and e.feature_key='ai_generation'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  if coalesce(has_user_override,false) then return user_enabled; end if;
  select true,e.enabled into has_org_entitlement,org_enabled from public.organization_feature_entitlements e
    where e.organization_id=target_organization_id and e.feature_key='ai_generation'
      and e.starts_at<=now() and (e.ends_at is null or e.ends_at>now());
  return coalesce(has_org_entitlement,true) and coalesce(org_enabled,true);
end
$function$;
revoke all on function public.byok_ai_feature_access(uuid,uuid) from public,anon,authenticated;
grant execute on function public.byok_ai_feature_access(uuid,uuid) to service_role;

-- Replace usage quotas with a short-lived abuse/concurrency guard. Request and
-- token counters remain for informational telemetry only. The 1-per-user and
-- 25-per-organization active request caps protect infrastructure; they reset
-- as requests finish/expire and do not impose daily/monthly/cost budgets.
create or replace function public.reserve_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer,target_model text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare
  actor_role text;
  active_user_requests bigint;
  active_org_requests bigint;
  reservation_id uuid;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode='42501';
  end if;
  select m.role into actor_role from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=actor_user_id;
  if actor_role not in ('owner','admin') then raise exception 'Owner or administrator required' using errcode='42501'; end if;
  if not public.byok_ai_feature_access(target_organization_id,actor_user_id) then
    raise exception 'AI generation feature is disabled' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,0));
  select count(*) into active_user_requests from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.user_id=actor_user_id and r.status='pending' and r.expires_at>now();
  select count(*) into active_org_requests from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.status='pending' and r.expires_at>now();
  if active_user_requests>=1 or active_org_requests>=25 then
    raise exception 'AI concurrency protection limit reached; retry after active requests finish' using errcode='54000';
  end if;
  -- Do not reserve or cap customer tokens or cost. Existing callers still pass
  -- an estimate for compatibility; it is intentionally ignored here.
  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens,reserved_cost_usd)
    values(target_organization_id,actor_user_id,0,0) returning id into reservation_id;
  return reservation_id;
end
$function$;

create or replace function public.reserve_scheduled_ai_usage(actor_user_id uuid,target_organization_id uuid,reserved_tokens integer,target_model text)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare
  active_org_requests bigint;
  reservation_id uuid;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id
      and m.user_id=actor_user_id and m.role in ('owner','admin'))
    or public.byok_ai_feature_access(target_organization_id,actor_user_id) is not true then
    raise exception 'Active AI-enabled organization administrator required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_organization_id::text,0));
  select count(*) into active_org_requests from public.ai_usage_reservations r
    where r.organization_id=target_organization_id and r.status='pending' and r.expires_at>now();
  if active_org_requests>=25 then raise exception 'AI concurrency protection limit reached' using errcode='54000'; end if;
  insert into public.ai_usage_reservations(organization_id,user_id,reserved_tokens,reserved_cost_usd)
    values(target_organization_id,actor_user_id,0,0) returning id into reservation_id;
  return reservation_id;
end
$function$;

-- Platform pricing must never be used to infer a customer provider's bill.
create or replace function public.calculate_ai_usage_cost()
returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare price public.system_ai_model_pricing%rowtype;
begin
  if new.provider is not null then return new; end if;
  if new.estimated_cost_usd is null and new.input_tokens+new.output_tokens>0 then
    select * into price from public.system_ai_model_pricing p where p.model=new.model
      and p.effective_from<=coalesce(new.created_at,now()) and (p.effective_until is null or p.effective_until>coalesce(new.created_at,now()))
      order by p.effective_from desc limit 1;
    if found then new.estimated_cost_usd:=ceil((new.input_tokens*price.input_cost_per_million+new.output_tokens*price.output_cost_per_million)/1000000*1000000)/1000000; end if;
  end if;
  return new;
end
$function$;

create or replace function public.store_scheduled_ai_suggestions(
  target_job_id uuid,target_lease_token uuid,target_reservation_id uuid,suggestions jsonb,
  input_token_count integer,output_token_count integer,provider_cost numeric
) returns integer language plpgsql security definer set search_path=pg_catalog,public,pg_temp
as $function$
declare
  job_row public.social_suggestion_jobs%rowtype;
  suggestion jsonb;
  suggestion_body text;
  suggestion_platform text;
  suggestion_number smallint;
  created_count integer:=0;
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
    or public.byok_ai_feature_access(job_row.organization_id,job_row.actor_user_id) is not true then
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
  select job_row.organization_id,job_row.actor_user_id,'generation','scheduled_social_suggestion',m.model,
    coalesce(input_token_count,0),coalesce(output_token_count,0),input_token_count is not null,output_token_count is not null,
    case when m.provider='openrouter' then provider_cost else null end,null,'succeeded',m.provider
  from public.organization_ai_task_models m where m.organization_id=job_row.organization_id and m.task_key='post_generation';
  update public.organization_ai_providers p set last_used_at=now(),connection_status='connected',last_error_code=null
    where p.organization_id=job_row.organization_id and p.provider=(select m.provider from public.organization_ai_task_models m where m.organization_id=job_row.organization_id and m.task_key='post_generation');
  insert into public.ai_provider_audit(organization_id,actor_user_id,provider,action,model)
    select job_row.organization_id,job_row.actor_user_id,m.provider,'request_succeeded',m.model
    from public.organization_ai_task_models m where m.organization_id=job_row.organization_id and m.task_key='post_generation';
  update public.social_suggestion_jobs set status='succeeded',lease_token=null,lease_expires_at=null,completed_at=now(),error_code=null
    where id=target_job_id;
  update public.organization_social_settings set suggestions_last_run_at=now(),suggestions_last_error_code=null
    where organization_id=job_row.organization_id;
  return created_count;
end
$function$;

revoke all on function public.reserve_ai_usage(uuid,uuid,integer,text) from public,anon,service_role;
grant execute on function public.reserve_ai_usage(uuid,uuid,integer,text) to authenticated;
revoke all on function public.reserve_scheduled_ai_usage(uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.reserve_scheduled_ai_usage(uuid,uuid,integer,text) to service_role;
revoke all on function public.calculate_ai_usage_cost() from public,anon,authenticated,service_role;
notify pgrst,'reload schema';
