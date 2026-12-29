create or replace function public.remove_system_admin_user_package(actor_user_id uuid,target_user_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare before_state jsonb; declare affected_orgs uuid[]; declare ended_at timestamptz:=now();
begin
  if auth.role() is distinct from 'service_role'
    or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  select array_agg(distinct a.organization_id) into affected_orgs
  from public.system_admin_package_assignments a
  where a.user_id=target_user_id and a.starts_at<=ended_at and (a.ends_at is null or a.ends_at>ended_at);
  if coalesce(cardinality(affected_orgs),0)=0 then raise exception 'Active user package not found' using errcode='P0002'; end if;

  select jsonb_build_object(
    'assignments',(select coalesce(jsonb_agg(to_jsonb(a)),'[]'::jsonb) from public.system_admin_package_assignments a where a.user_id=target_user_id and a.organization_id=any(affected_orgs) and a.starts_at<=ended_at and (a.ends_at is null or a.ends_at>ended_at)),
    'limits',(select coalesce(jsonb_agg(to_jsonb(l)),'[]'::jsonb) from public.user_ai_limits l where l.user_id=target_user_id and l.organization_id=any(affected_orgs)),
    'features',(select coalesce(jsonb_agg(to_jsonb(f)),'[]'::jsonb) from public.user_feature_overrides f where f.user_id=target_user_id and f.organization_id=any(affected_orgs) and (f.ends_at is null or f.ends_at>ended_at))
  ) into before_state;

  update public.system_admin_package_assignments a set ends_at=ended_at
    where a.user_id=target_user_id and a.organization_id=any(affected_orgs)
      and a.starts_at<=ended_at and (a.ends_at is null or a.ends_at>ended_at);
  update public.user_ai_limits l set ends_at=greatest(ended_at,l.starts_at+interval '1 microsecond'),updated_at=ended_at
    where l.user_id=target_user_id and l.organization_id=any(affected_orgs)
      and (l.ends_at is null or l.ends_at>ended_at);
  update public.user_feature_overrides f set ends_at=greatest(ended_at,f.starts_at+interval '1 microsecond'),updated_at=ended_at,updated_by=actor_user_id
    where f.user_id=target_user_id and f.organization_id=any(affected_orgs)
      and (f.ends_at is null or f.ends_at>ended_at);

  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
  values(actor_user_id,'package_updated',before_state,jsonb_build_object('packageRemoved',true,'userId',target_user_id,'organizationIds',affected_orgs,'endedAt',ended_at));
end
$function$;
revoke all on function public.remove_system_admin_user_package(uuid,uuid) from public,anon,authenticated;
grant execute on function public.remove_system_admin_user_package(uuid,uuid) to service_role;
