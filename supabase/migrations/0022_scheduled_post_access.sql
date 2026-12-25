-- Scheduled work must obey the same active-organization entitlement check as
-- interactive routes. Cancellation is a state change, not a destructive delete.
do $preflight$
begin
  if to_regprocedure('public.enqueue_social_publication(uuid,uuid,timestamptz,uuid)') is null
    or to_regclass('public.social_schedule_jobs') is null then
    raise exception '0022 requires the scheduler queue from migration 0013';
  end if;
end
$preflight$;

do $queue_index$
begin
  if exists (select 1 from pg_constraint where conrelid='public.social_schedule_jobs'::regclass
    and conname='social_schedule_jobs_organization_id_post_id_key') then
    alter table public.social_schedule_jobs drop constraint social_schedule_jobs_organization_id_post_id_key;
  end if;
end
$queue_index$;
create unique index if not exists social_schedule_jobs_one_active_post_idx
  on public.social_schedule_jobs(organization_id,post_id)
  where status in ('queued','leased','succeeded','uncertain');

create or replace function public.enqueue_social_publication(
  target_organization_id uuid, target_post_id uuid, publish_at timestamptz, request_idempotency_key uuid
) returns uuid
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $function$
declare actor_role text;
declare publication_mode text;
declare post_row record;
declare existing_job public.social_schedule_jobs%rowtype;
declare new_job_id uuid;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not asystent_private.is_org_member(target_organization_id) then raise exception 'Active organization membership required' using errcode = '42501'; end if;
  select m.role into actor_role from public.organization_members m
  where m.organization_id = target_organization_id and m.user_id = auth.uid();
  if actor_role is null or actor_role not in ('owner','admin') then raise exception 'Owner or administrator required' using errcode = '42501'; end if;
  if publish_at is null or publish_at < now() + interval '10 seconds'
    or publish_at > now() + interval '1 year' or request_idempotency_key is null then
    raise exception 'Invalid schedule time or idempotency key' using errcode = '22023';
  end if;
  select s.publication_mode into publication_mode from public.organization_social_settings s where s.organization_id = target_organization_id;
  if publication_mode is null or publication_mode not in ('approval','automatic') then
    raise exception 'Scheduled publishing is disabled in manual mode' using errcode = '55000';
  end if;
  if publication_mode = 'automatic' and not exists (
    select 1 from public.organization_social_settings s where s.organization_id = target_organization_id and s.automation_enabled
  ) then raise exception 'Automatic publishing is paused' using errcode = '55000'; end if;
  select * into existing_job from public.social_schedule_jobs j
  where j.organization_id = target_organization_id and j.idempotency_key = request_idempotency_key;
  if found then
    if existing_job.post_id = target_post_id and existing_job.scheduled_at = publish_at then return existing_job.id; end if;
    raise exception 'Idempotency key was already used for different schedule data' using errcode = '23505';
  end if;
  select p.id,p.organization_id,p.platform,p.status into post_row from public.social_posts p
  where p.organization_id = target_organization_id and p.id = target_post_id for update;
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
  if post_row.status <> 'approved' then raise exception 'Only approved posts can be scheduled' using errcode = '55000'; end if;
  insert into public.social_schedule_jobs(organization_id,post_id,platform,idempotency_key,scheduled_at)
  values (target_organization_id,target_post_id,post_row.platform,request_idempotency_key,publish_at) returning id into new_job_id;
  update public.social_posts set status='scheduled',scheduled_at=publish_at,updated_at=now()
  where organization_id=target_organization_id and id=target_post_id;
  insert into public.social_publications(organization_id,post_id,platform,status,idempotency_key)
  values (target_organization_id,target_post_id,post_row.platform,'queued',request_idempotency_key);
  return new_job_id;
exception when unique_violation then
  raise exception 'Post is already scheduled or idempotency key was already used' using errcode = '23505';
end
$function$;

create function public.cancel_scheduled_social_post(target_organization_id uuid,target_post_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare actor_role text;
declare job_row public.social_schedule_jobs%rowtype;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;
  select m.role into actor_role from public.organization_members m
  where m.organization_id=target_organization_id and m.user_id=auth.uid();
  if actor_role not in ('owner','admin') then raise exception 'Owner or administrator required' using errcode = '42501'; end if;
  select * into job_row from public.social_schedule_jobs j
  where j.organization_id=target_organization_id and j.post_id=target_post_id and j.status='queued' for update;
  if not found then raise exception 'Queued post not found or already claimed' using errcode = 'P0002'; end if;
  update public.social_schedule_jobs set status='failed',error_code='cancelled_by_user',completed_at=now()
  where id=job_row.id;
  update public.social_publications set status='failed',error_code='cancelled_by_user',completed_at=now()
  where organization_id=target_organization_id and idempotency_key=job_row.idempotency_key and status='queued';
  update public.social_posts set status='approved',scheduled_at=null,last_error=null,updated_at=now()
  where organization_id=target_organization_id and id=target_post_id and status='scheduled';
end
$function$;

revoke all on function public.enqueue_social_publication(uuid,uuid,timestamptz,uuid) from public,anon;
grant execute on function public.enqueue_social_publication(uuid,uuid,timestamptz,uuid) to authenticated;
revoke all on function public.cancel_scheduled_social_post(uuid,uuid) from public,anon;
grant execute on function public.cancel_scheduled_social_post(uuid,uuid) to authenticated;
notify pgrst, 'reload schema';
