-- Public offer of packages: price label and description shown to clients on
-- the "Plany" page. Payment happens privately; the administrator assigns the
-- package afterwards. Additive only; the packages table stays closed and is
-- exposed through two narrow security-definer functions.
do $preflight$
begin
  if to_regclass('public.system_admin_packages') is null or to_regclass('public.system_feature_flags') is null then
    raise exception '0063 requires package management migrations';
  end if;
end
$preflight$;

alter table public.system_admin_packages add column if not exists price_label text not null default ''
  check (char_length(price_label) <= 60);
alter table public.system_admin_packages add column if not exists offer_description text not null default ''
  check (char_length(offer_description) <= 600);
alter table public.system_admin_packages add column if not exists listed boolean not null default true;
alter table public.system_admin_packages add column if not exists sort_order smallint not null default 0;

create or replace function public.set_system_admin_package_offer(actor_user_id uuid, target_package_id uuid,
  new_price_label text, new_description text, new_listed boolean, new_sort_order smallint)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare before_state jsonb;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  select jsonb_build_object('price_label',price_label,'offer_description',offer_description,'listed',listed,'sort_order',sort_order)
    into before_state from public.system_admin_packages where package_id=target_package_id;
  if before_state is null then raise exception 'Package not found' using errcode='P0002'; end if;
  update public.system_admin_packages set price_label=left(trim(coalesce(new_price_label,'')),60),
    offer_description=left(trim(coalesce(new_description,'')),600), listed=coalesce(new_listed,true), sort_order=coalesce(new_sort_order,0)
    where package_id=target_package_id;
  insert into public.system_admin_audit(actor_user_id,action,before_state,after_state)
    values(actor_user_id,'package_updated',before_state,jsonb_build_object('packageId',target_package_id,'offerUpdated',true));
end
$function$;
revoke all on function public.set_system_admin_package_offer(uuid,uuid,text,text,boolean,smallint) from public,anon,authenticated;
grant execute on function public.set_system_admin_package_offer(uuid,uuid,text,text,boolean,smallint) to service_role;

-- Marketing data only: active, listed packages with the names of included tabs.
create or replace function public.get_package_offers()
returns jsonb language sql stable security definer set search_path=pg_catalog,public
as $function$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.package_id,'name',p.name,'price',p.price_label,'description',p.offer_description,
    'features',(select coalesce(jsonb_agg(coalesce(nullif(f.description,''),f.feature_key) order by f.feature_key),'[]'::jsonb)
                from public.system_feature_flags f where f.feature_key=any(p.feature_keys) and f.feature_key<>'maintenance_mode')
  ) order by p.sort_order, p.created_at),'[]'::jsonb)
  from public.system_admin_packages p where p.active and p.listed;
$function$;
revoke all on function public.get_package_offers() from public,anon;
grant execute on function public.get_package_offers() to authenticated, service_role;

notify pgrst,'reload schema';
