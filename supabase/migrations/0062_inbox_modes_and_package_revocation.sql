-- Inbox processing modes, client-managed categories and full package revocation.
-- Additive in effect: the channel mode allow-list is widened (no existing value
-- becomes invalid), category owners may delete their own categories, and
-- removing a user's package now blocks every paid feature for that user.
do $preflight$
begin
  if to_regclass('public.inbox_channel_settings') is null or to_regclass('public.inbox_categories') is null then
    raise exception '0062 requires the intelligent inbox migration (0047)';
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.inbox_channel_settings'::regclass and conname='inbox_channel_settings_mode_check') then
    raise exception '0062 cannot find inbox_channel_settings_mode_check; reconcile migration history';
  end if;
  if to_regprocedure('public.remove_system_admin_user_package(uuid,uuid)') is null then
    raise exception '0062 requires package management migrations (0060, 0061)';
  end if;
end
$preflight$;

-- 1. Channel modes: triage = only categorise, suggest = categorise + draft for
--    approval, automatic = categorise + reply automatically when the AI has
--    confirmed knowledge (otherwise the case lands in "Problemy").
alter table public.inbox_channel_settings drop constraint inbox_channel_settings_mode_check;
alter table public.inbox_channel_settings add constraint inbox_channel_settings_mode_check
  check (mode in ('off','triage','suggest','automatic','selected_categories'));

-- 2. Categories are created and managed by the client; owners/admins may delete
--    their own categories (RLS policy inbox_categories_tenant_admin already
--    covers ALL commands for owner/admin of the same organization).
grant delete on public.inbox_categories to authenticated;
alter table public.inbox_categories add column if not exists sort_order smallint not null default 0;

-- 3. Package revocation must really remove access. Ending the user overrides
--    made access fall back to organisation-level entitlements, so a revoked
--    user could still open paid tabs. Now every feature gets an explicit,
--    open-ended "disabled" override until the administrator assigns a package.
create or replace function public.remove_system_admin_user_package(actor_user_id uuid,target_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare before_state jsonb; declare affected_orgs uuid[]; declare ended_at timestamptz:=now(); declare feature text; declare org uuid;
begin
  if auth.role() is distinct from 'service_role'
    or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  select array_agg(distinct m.organization_id) into affected_orgs
  from public.organization_members m where m.user_id=target_user_id;
  if coalesce(cardinality(affected_orgs),0)=0 then raise exception 'User has no organization membership' using errcode='P0002'; end if;

  select jsonb_build_object(
    'assignments',(select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from public.system_admin_package_assignments a where a.user_id=target_user_id and a.starts_at<=ended_at and (a.ends_at is null or a.ends_at>ended_at)),
    'features',(select coalesce(jsonb_agg(to_jsonb(f)),'[]'::jsonb) from public.user_feature_overrides f where f.user_id=target_user_id and (f.ends_at is null or f.ends_at>ended_at))
  ) into before_state;

  update public.system_admin_package_assignments a set ends_at=ended_at
    where a.user_id=target_user_id and a.starts_at<=ended_at and (a.ends_at is null or a.ends_at>ended_at);
  update public.user_ai_limits l set ends_at=greatest(ended_at,l.starts_at+interval '1 microsecond'),updated_at=ended_at
    where l.user_id=target_user_id and (l.ends_at is null or l.ends_at>ended_at);
  foreach org in array affected_orgs loop
    for feature in select feature_key from public.system_feature_flags loop
      insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
        values(org,target_user_id,feature,false,ended_at,null,actor_user_id)
      on conflict(organization_id,user_id,feature_key) do update
        set enabled=false,starts_at=ended_at,ends_at=null,updated_by=actor_user_id,updated_at=ended_at;
    end loop;
  end loop;

  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
  values(actor_user_id,'package_updated',before_state,jsonb_build_object('packageRemoved',true,'accessRevoked',true,'userId',target_user_id,'organizationIds',affected_orgs,'endedAt',ended_at));
end
$function$;
revoke all on function public.remove_system_admin_user_package(uuid,uuid) from public,anon,authenticated;
grant execute on function public.remove_system_admin_user_package(uuid,uuid) to service_role;

notify pgrst,'reload schema';
