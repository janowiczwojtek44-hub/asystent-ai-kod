-- Fix: the feature_keys parameter shadowed the system_admin_packages.feature_keys
-- column (42702 "column reference is ambiguous"), so editing a package failed.

create or replace function public.update_system_admin_package(actor_user_id uuid,target_package_id uuid,package_name text,feature_keys text[])
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare new_keys text[] := coalesce(update_system_admin_package.feature_keys,'{}'); declare old_state jsonb; declare new_state jsonb; declare assignment record; declare feature text;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  if char_length(btrim(coalesce(package_name,''))) not between 1 and 120 or exists(select 1 from unnest(new_keys) f where not exists(select 1 from public.system_feature_flags sf where sf.feature_key=f)) then raise exception 'Invalid package' using errcode='22023'; end if;
  select to_jsonb(p) into old_state from public.system_admin_packages p where p.package_id=target_package_id for update;
  if old_state is null then raise exception 'Package not found' using errcode='P0002'; end if;
  update public.system_admin_packages set name=btrim(package_name),feature_keys=new_keys where package_id=target_package_id;
  update public.system_feature_flags set enabled=true,updated_at=now(),updated_by=actor_user_id where feature_key=any(new_keys);
  select to_jsonb(p) into new_state from public.system_admin_packages p where p.package_id=target_package_id;
  for assignment in select a.* from public.system_admin_package_assignments a where a.package_id=target_package_id and a.starts_at<=now() and (a.ends_at is null or a.ends_at>now()) loop
    if assignment.user_id is null then
      for feature in select feature_key from public.system_feature_flags loop
        insert into public.organization_feature_entitlements(organization_id,feature_key,enabled,starts_at,ends_at,updated_by)
          values(assignment.organization_id,feature,feature=any(new_keys),assignment.starts_at,assignment.ends_at,actor_user_id)
        on conflict(organization_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
      end loop;
    else
      for feature in select feature_key from public.system_feature_flags loop
        insert into public.user_feature_overrides(organization_id,user_id,feature_key,enabled,starts_at,ends_at,updated_by)
          values(assignment.organization_id,assignment.user_id,feature,feature=any(new_keys),assignment.starts_at,assignment.ends_at,actor_user_id)
        on conflict(organization_id,user_id,feature_key) do update set enabled=excluded.enabled,starts_at=excluded.starts_at,ends_at=excluded.ends_at,updated_by=actor_user_id,updated_at=now();
      end loop;
    end if;
  end loop;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state) values(actor_user_id,'package_updated',old_state,new_state);
end
$function$;
revoke all on function public.update_system_admin_package(uuid,uuid,text,text[]) from public,anon,authenticated;
grant execute on function public.update_system_admin_package(uuid,uuid,text,text[]) to service_role;
