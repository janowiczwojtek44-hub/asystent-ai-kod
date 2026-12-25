-- Administrator read of every package offer (including unlisted ones).
create or replace function public.get_system_admin_package_offers(actor_user_id uuid)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  return coalesce((select jsonb_object_agg(package_id::text, jsonb_build_object('price',price_label,'description',offer_description,'listed',listed,'sortOrder',sort_order))
    from public.system_admin_packages), '{}'::jsonb);
end
$function$;
revoke all on function public.get_system_admin_package_offers(uuid) from public,anon,authenticated;
grant execute on function public.get_system_admin_package_offers(uuid) to service_role;
notify pgrst,'reload schema';
