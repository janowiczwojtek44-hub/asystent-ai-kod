alter table public.system_admin_audit drop constraint system_admin_audit_action_check;
alter table public.system_admin_audit add constraint system_admin_audit_action_check check (action in (
  'organization_access_updated','organization_ai_limits_updated','user_feature_updated','organization_feature_updated',
  'system_feature_updated','user_ai_limits_updated','package_created','package_updated','package_deleted','package_assigned','payment_received',
  'customer_note_updated','user_banned','user_unbanned','password_reset_requested','user_deletion_requested','user_deleted',
  'platform_ai_budget_updated','model_pricing_updated','ai_usage_reset'
));

insert into public.system_feature_flags(feature_key,enabled,description) values
  ('automations',true,'Automatyzacje'),
  ('ai_style',true,'Styl AI'),
  ('ai_knowledge',true,'Baza wiedzy AI'),
  ('statistics',true,'Statystyki'),
  ('integrations',true,'Integracje'),
  ('company_profile',true,'Profil firmy'),
  ('settings',true,'Ustawienia')
on conflict(feature_key) do nothing;

create or replace function public.update_system_admin_package(actor_user_id uuid,target_package_id uuid,package_name text,feature_keys text[])
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb; declare new_state jsonb; declare assignment record; declare feature text;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if char_length(btrim(coalesce(package_name,''))) not between 1 and 120 or exists(select 1 from unnest(coalesce(feature_keys,'{}')) f where not exists(select 1 from public.system_feature_flags sf where sf.feature_key=f)) then raise exception 'Invalid package' using errcode='22023'; end if;
  select to_jsonb(p) into old_state from public.system_admin_packages p where p.package_id=target_package_id for update;
  if old_state is null then raise exception 'Package not found' using errcode='P0002'; end if;
  update public.system_admin_packages set name=btrim(package_name),feature_keys=coalesce(feature_keys,'{}') where package_id=target_package_id;
  update public.system_feature_flags set enabled=true,updated_at=now(),updated_by=actor_user_id where feature_key=any(coalesce(feature_keys,'{}'));
  select to_jsonb(p) into new_state from public.system_admin_packages p where p.package_id=target_package_id;
  for assignment in select a.* from public.system_admin_package_assignments a where a.package_id=target_package_id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now()) loop
    if assignment.user_id is null then
      for feature in select feature_key from public.system_feature_flags loop
        insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
          values(assignment.organization_id,feature,feature=any(coalesce(feature_keys,'{}')),assignment.starts_at,assignment.ends_at,actor_user_id)
        on conflict(organization_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
      end loop;
    else
      for feature in select feature_key from public.system_feature_flags loop
        insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
          values(assignment.organization_id,assignment.user_id,feature,feature=any(coalesce(feature_keys,'{}')),assignment.starts_at,assignment.ends_at,actor_user_id)
        on conflict(organization_id,user_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
      end loop;
    end if;
  end loop;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state) values(actor_user_id,'package_updated',old_state,new_state);
end
$function$;

create or replace function public.delete_system_admin_package(actor_user_id uuid,target_package_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare old_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  select to_jsonb(p) into old_state from public.system_admin_packages p where p.package_id=target_package_id for update;
  if old_state is null then raise exception 'Package not found' using errcode='P0002'; end if;
  if exists(select 1 from public.system_admin_package_assignments where package_id=target_package_id)
    or exists(select 1 from public.system_admin_payments where package_id=target_package_id) then
    raise exception 'Package has assignment or payment history and cannot be deleted' using errcode='55000';
  end if;
  delete from public.system_admin_packages where package_id=target_package_id;
  insert into public.system_admin_audit(actor_user_id,action,before_state) values(actor_user_id,'package_deleted',old_state);
end
$function$;

create or replace function public.assign_system_admin_package(actor_user_id uuid,target_user_id uuid,target_package_id uuid,new_starts_at timestamptz,new_ends_at timestamptz)
returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare org_id uuid; declare pkg public.system_admin_packages%rowtype; declare assignment_id uuid; declare feature text;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if new_starts_at is null or (new_ends_at is not null and new_ends_at<=new_starts_at) then raise exception 'Invalid package period' using errcode='22023'; end if;
  select m.organization_id into org_id from public.organization_members m where m.user_id=target_user_id order by m.created_at desc,m.organization_id limit 1;
  if org_id is null then raise exception 'User has no organization membership' using errcode='22023'; end if;
  select * into pkg from public.system_admin_packages where package_id=target_package_id and active;
  if not found then raise exception 'Active package not found' using errcode='P0002'; end if;
  update public.system_feature_flags set enabled=true,updated_at=now(),updated_by=actor_user_id where feature_key=any(pkg.feature_keys);
  update public.system_admin_package_assignments a set ends_at=new_starts_at
    where a.user_id=target_user_id and a.starts_at<new_starts_at
      and (a.ends_at is null or a.ends_at>new_starts_at);
  insert into public.system_admin_package_assignments(package_id,organization_id,user_id,starts_at,ends_at,assigned_by)
    values(target_package_id,org_id,target_user_id,new_starts_at,new_ends_at,actor_user_id) returning system_admin_package_assignments.assignment_id into assignment_id;
  insert into public.user_ai_limits(organization_id,user_id,daily_request_limit,monthly_request_limit,daily_token_limit,monthly_token_limit,monthly_cost_limit_usd,starts_at,ends_at,updated_by)
    values(org_id,target_user_id,pkg.daily_request_limit,pkg.monthly_request_limit,pkg.daily_token_limit,pkg.monthly_token_limit,pkg.monthly_cost_limit_usd,new_starts_at,new_ends_at,actor_user_id)
  on conflict(organization_id,user_id) do update set daily_request_limit=excluded.daily_request_limit,monthly_request_limit=excluded.monthly_request_limit,daily_token_limit=excluded.daily_token_limit,monthly_token_limit=excluded.monthly_token_limit,monthly_cost_limit_usd=excluded.monthly_cost_limit_usd,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
  for feature in select feature_key from public.system_feature_flags loop
    insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
      values(org_id,target_user_id,feature,feature=any(pkg.feature_keys),new_starts_at,new_ends_at,actor_user_id)
    on conflict(organization_id,user_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
  end loop;
  insert into public.system_admin_audit(actor_user_id,organization_id,action,after_state)
    values(actor_user_id,org_id,'package_assigned',jsonb_build_object('assignmentId',assignment_id,'userId',target_user_id,'packageId',target_package_id,'startsAt',new_starts_at,'endsAt',new_ends_at));
  return assignment_id;
end
$function$;

create function public.get_system_admin_user_package_overview(actor_user_id uuid,target_user_ids uuid[])
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  return coalesce((
    select jsonb_object_agg(active.user_id::text,jsonb_build_object('name',active.name,'endsAt',active.ends_at))
    from (
      select distinct on (a.user_id) a.user_id,p.name,a.ends_at
      from public.system_admin_package_assignments a join public.system_admin_packages p on p.package_id=a.package_id
      where a.user_id=any(coalesce(target_user_ids,'{}')) and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now())
      order by a.user_id,a.starts_at desc,a.assigned_at desc
    ) active
  ),'{}'::jsonb);
end
$function$;

revoke all on function public.update_system_admin_package(uuid,uuid,text,text[]) from public,anon,authenticated;
revoke all on function public.delete_system_admin_package(uuid,uuid) from public,anon,authenticated;
revoke all on function public.assign_system_admin_package(uuid,uuid,uuid,timestamptz,timestamptz) from public,anon,authenticated;
revoke all on function public.get_system_admin_user_package_overview(uuid,uuid[]) from public,anon,authenticated;
grant execute on function public.update_system_admin_package(uuid,uuid,text,text[]) to service_role;
grant execute on function public.delete_system_admin_package(uuid,uuid) to service_role;
grant execute on function public.assign_system_admin_package(uuid,uuid,uuid,timestamptz,timestamptz) to service_role;
grant execute on function public.get_system_admin_user_package_overview(uuid,uuid[]) to service_role;
