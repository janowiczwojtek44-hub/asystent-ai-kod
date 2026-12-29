-- Central, tenant-scoped schedules and execution history for background work.
-- One scheduler endpoint remains the only entry point.
do $preflight$
begin
  if to_regclass('public.organizations') is null
    or to_regclass('public.organization_members') is null
    or to_regclass('public.organization_integrations') is null
    or to_regclass('public.inbox_cases') is null then
    raise exception '0053 requires the organization, integration and inbox migrations';
  end if;
end
$preflight$;

create table public.organization_automation_settings (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  automation_key text not null check (automation_key in ('gmail_monitor')),
  enabled boolean not null default false,
  mode text not null default 'off' check (mode in ('off','monitor','prepare')),
  interval_minutes smallint not null default 120 check (interval_minutes between 30 and 1440),
  timezone text not null default 'Europe/Warsaw' check (char_length(timezone) between 1 and 80),
  weekdays smallint[] not null default array[1,2,3,4,5,6,7]::smallint[]
    check (cardinality(weekdays) between 1 and 7 and weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
  active_start time not null default '08:00',
  active_end time not null default '20:00',
  quiet_hours_enabled boolean not null default true,
  quiet_start time not null default '20:00',
  quiet_end time not null default '08:00',
  ai_provider_consent boolean not null default false,
  ai_cost_consent boolean not null default false,
  automation_consent boolean not null default false,
  publish_consent boolean not null default false,
  send_consent boolean not null default false,
  next_run_at timestamptz,
  last_run_at timestamptz,
  last_status text check (last_status is null or last_status in ('succeeded','failed','skipped')),
  last_error_code text check (last_error_code is null or char_length(last_error_code) <= 80),
  updated_by uuid references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (organization_id,automation_key),
  check ((enabled and mode <> 'off' and next_run_at is not null and automation_consent)
    or (not enabled and next_run_at is null and mode='off')),
  check (mode <> 'prepare' or (ai_provider_consent and ai_cost_consent)),
  check (not publish_consent and not send_consent)
);
create index organization_automation_due_idx on public.organization_automation_settings(next_run_at,organization_id)
  where enabled and next_run_at is not null;

create table public.automation_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  automation_key text not null,
  scheduled_for timestamptz not null,
  status text not null default 'running' check (status in ('running','succeeded','failed','skipped')),
  items_found integer not null default 0 check (items_found between 0 and 10000),
  items_processed integer not null default 0 check (items_processed between 0 and 10000),
  error_code text check (error_code is null or char_length(error_code) <= 80),
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details)='object'),
  foreign key (organization_id,automation_key) references public.organization_automation_settings(organization_id,automation_key) on delete restrict,
  unique (organization_id,automation_key,scheduled_for),
  check ((status='running') = (completed_at is null))
);
create index automation_runs_tenant_history_idx on public.automation_runs(organization_id,started_at desc);

alter table public.organization_automation_settings enable row level security;
alter table public.organization_automation_settings force row level security;
alter table public.automation_runs enable row level security;
alter table public.automation_runs force row level security;
revoke all on public.organization_automation_settings,public.automation_runs from public,anon,authenticated,service_role;
grant select on public.organization_automation_settings,public.automation_runs to authenticated;
grant select,insert,update on public.organization_automation_settings to service_role;
grant select,insert,update on public.automation_runs to service_role;
create policy automation_settings_tenant_read on public.organization_automation_settings for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy automation_runs_tenant_read on public.automation_runs for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));

create function public.save_automation_settings(
  actor_user_id uuid,target_organization_id uuid,target_automation_key text,target_enabled boolean,target_mode text,
  target_interval_minutes integer,target_timezone text,target_weekdays smallint[],
  target_active_start time,target_active_end time,target_quiet_enabled boolean,target_quiet_start time,target_quiet_end time,
  target_ai_provider_consent boolean,target_ai_cost_consent boolean,target_automation_consent boolean
) returns public.organization_automation_settings
language plpgsql security definer set search_path=pg_catalog,public,auth
as $function$
declare org_id uuid; result public.organization_automation_settings%rowtype;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or target_automation_key <> 'gmail_monitor'
    or target_mode not in ('off','monitor','prepare')
    or target_interval_minutes not between 30 and 1440
    or cardinality(target_weekdays) not between 1 and 7
    or not target_weekdays <@ array[1,2,3,4,5,6,7]::smallint[] then
    raise exception 'Invalid automation settings' using errcode='22023';
  end if;
  select m.organization_id into org_id from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=actor_user_id and m.role in ('owner','admin')
      and asystent_private.organization_access_is_enabled(m.organization_id)
    limit 1;
  if org_id is null then raise exception 'Organization administrator required' using errcode='42501'; end if;
  if target_enabled and (target_mode='off' or not target_automation_consent) then
    raise exception 'Automation consent and an active mode are required' using errcode='42501';
  end if;
  if target_enabled and target_mode='prepare' and not (target_ai_provider_consent and target_ai_cost_consent) then
    raise exception 'AI provider and cost consent are required' using errcode='42501';
  end if;
  if target_enabled and not exists(select 1 from public.organization_integrations i
    where i.organization_id=org_id and i.provider='google_gmail' and i.connection_status='connected') then
    raise exception 'A connected Gmail account is required' using errcode='55000';
  end if;
  insert into public.organization_automation_settings(
    organization_id,automation_key,enabled,mode,interval_minutes,timezone,weekdays,active_start,active_end,
    quiet_hours_enabled,quiet_start,quiet_end,ai_provider_consent,ai_cost_consent,automation_consent,
    publish_consent,send_consent,next_run_at,updated_by,updated_at
  ) values (
    org_id,target_automation_key,target_enabled,case when target_enabled then target_mode else 'off' end,
    target_interval_minutes,target_timezone,target_weekdays,target_active_start,target_active_end,
    target_quiet_enabled,target_quiet_start,target_quiet_end,target_ai_provider_consent,target_ai_cost_consent,
    target_automation_consent,false,false,
    case when target_enabled then now()+interval '1 minute' else null end,actor_user_id,now()
  ) on conflict(organization_id,automation_key) do update set
    enabled=excluded.enabled,mode=excluded.mode,interval_minutes=excluded.interval_minutes,timezone=excluded.timezone,
    weekdays=excluded.weekdays,active_start=excluded.active_start,active_end=excluded.active_end,
    quiet_hours_enabled=excluded.quiet_hours_enabled,quiet_start=excluded.quiet_start,quiet_end=excluded.quiet_end,
    ai_provider_consent=excluded.ai_provider_consent,ai_cost_consent=excluded.ai_cost_consent,
    automation_consent=excluded.automation_consent,publish_consent=false,send_consent=false,
    next_run_at=case when excluded.enabled then now()+interval '1 minute' else null end,
    updated_by=excluded.updated_by,updated_at=now()
  returning * into result;
  return result;
end
$function$;
revoke all on function public.save_automation_settings(uuid,uuid,text,boolean,text,integer,text,smallint[],time,time,boolean,time,time,boolean,boolean,boolean) from public,anon,service_role;
grant execute on function public.save_automation_settings(uuid,uuid,text,boolean,text,integer,text,smallint[],time,time,boolean,time,time,boolean,boolean,boolean) to authenticated;

create function public.claim_due_automations(batch_size integer default 10)
returns table(run_id uuid,organization_id uuid,automation_key text,mode text,interval_minutes smallint,
  timezone text,weekdays smallint[],active_start time,active_end time,quiet_hours_enabled boolean,quiet_start time,quiet_end time,
  ai_provider_consent boolean,ai_cost_consent boolean,automation_consent boolean,scheduled_for timestamptz)
language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or batch_size not between 1 and 50 then
    raise exception 'Server role and valid batch size required' using errcode='42501';
  end if;
  return query
  with eligible as (
    select s.organization_id,s.automation_key,s.next_run_at
    from public.organization_automation_settings s
    where s.enabled and s.next_run_at<=now() and s.automation_consent
      and extract(isodow from (now() at time zone s.timezone))::smallint=any(s.weekdays)
      and (now() at time zone s.timezone)::time>=s.active_start
      and (now() at time zone s.timezone)::time<s.active_end
      and (not s.quiet_hours_enabled or not (
        case when s.quiet_start<s.quiet_end then (now() at time zone s.timezone)::time>=s.quiet_start and (now() at time zone s.timezone)::time<s.quiet_end
        else (now() at time zone s.timezone)::time>=s.quiet_start or (now() at time zone s.timezone)::time<s.quiet_end end))
      and (s.mode<>'prepare' or (s.ai_provider_consent and s.ai_cost_consent))
    order by s.next_run_at,s.organization_id
    for update skip locked limit batch_size
  ), reserved as (
    update public.organization_automation_settings s
      set next_run_at=now()+make_interval(mins=>s.interval_minutes)+make_interval(secs=>(random()*least(600,s.interval_minutes*6))::integer),updated_at=now()
    from eligible e where s.organization_id=e.organization_id and s.automation_key=e.automation_key
    returning s.*,(select e.next_run_at from eligible e where e.organization_id=s.organization_id and e.automation_key=s.automation_key) as due_at
  ), logged as (
    insert into public.automation_runs(organization_id,automation_key,scheduled_for)
    select r.organization_id,r.automation_key,r.due_at from reserved r
    on conflict on constraint automation_runs_organization_id_automation_key_scheduled_fo_key do nothing
    returning automation_runs.id,automation_runs.organization_id,automation_runs.automation_key,automation_runs.scheduled_for
  )
  select l.id,r.organization_id,r.automation_key,r.mode,r.interval_minutes,r.timezone,r.weekdays,r.active_start,r.active_end,
    r.quiet_hours_enabled,r.quiet_start,r.quiet_end,r.ai_provider_consent,r.ai_cost_consent,r.automation_consent,l.scheduled_for
  from logged l join reserved r on l.organization_id=r.organization_id and l.automation_key=r.automation_key;
end
$function$;
revoke all on function public.claim_due_automations(integer) from public,anon,authenticated;
grant execute on function public.claim_due_automations(integer) to service_role;

create function public.finish_automation_run(target_run_id uuid,target_status text,target_items_found integer default 0,
  target_items_processed integer default 0,target_error_code text default null,target_details jsonb default '{}'::jsonb)
returns boolean language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare org_id uuid; key text;
begin
  if auth.role() is distinct from 'service_role' or target_status not in ('succeeded','failed','skipped')
    or target_items_found not between 0 and 10000 or target_items_processed not between 0 and 10000
    or jsonb_typeof(target_details)<>'object' then raise exception 'Invalid automation result' using errcode='42501'; end if;
  update public.automation_runs set status=target_status,items_found=target_items_found,items_processed=target_items_processed,
    error_code=left(target_error_code,80),details=target_details,completed_at=now()
    where id=target_run_id and status='running' returning organization_id,automation_key into org_id,key;
  if org_id is null then return false; end if;
  update public.organization_automation_settings set last_run_at=now(),last_status=target_status,last_error_code=left(target_error_code,80)
    where organization_id=org_id and automation_key=key;
  return true;
end
$function$;
revoke all on function public.finish_automation_run(uuid,text,integer,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.finish_automation_run(uuid,text,integer,integer,text,jsonb) to service_role;

comment on table public.organization_automation_settings is 'Tenant-owned schedules and explicit consents for the shared background automation engine.';
comment on table public.automation_runs is 'Tenant-readable execution history created only by the shared service worker.';
notify pgrst,'reload schema';
