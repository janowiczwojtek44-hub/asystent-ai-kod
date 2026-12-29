-- Pakiet można usunąć, gdy nikt go teraz nie ma (brak aktywnych i przyszłych przypisań) i nie było za niego płatności.
-- Wygasła historia przypisań trafia najpierw do dziennika administratora (system_admin_audit), a potem jest usuwana.
-- Zapis „ta firma wykorzystała już okres próbny” zostaje: assignment_id staje się NULL zamiast kasowania wiersza.

alter table public.free_trial_claims alter column assignment_id drop not null;
alter table public.free_trial_claims drop constraint free_trial_claims_assignment_id_fkey;
alter table public.free_trial_claims add constraint free_trial_claims_assignment_id_fkey
  foreign key (assignment_id) references public.system_admin_package_assignments(assignment_id) on delete set null;

create or replace function public.delete_system_admin_package(actor_user_id uuid, target_package_id uuid)
returns void language plpgsql security definer set search_path to 'pg_catalog', 'public'
as $function$
declare old_state jsonb; declare history jsonb; declare holders integer; declare holds_until timestamptz; declare open_ended boolean;
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins where user_id=actor_user_id) then
    raise exception 'System administrator required' using errcode='42501';
  end if;
  select to_jsonb(p) into old_state from public.system_admin_packages p where p.package_id=target_package_id for update;
  if old_state is null then raise exception 'Package not found' using errcode='P0002'; end if;
  if exists(select 1 from public.system_admin_payments where package_id=target_package_id) then
    raise exception 'Package has payment history and cannot be deleted' using errcode='55006';
  end if;
  select count(*), max(a.ends_at), coalesce(bool_or(a.ends_at is null), false) into holders, holds_until, open_ended
    from public.system_admin_package_assignments a
    where a.package_id=target_package_id and (a.ends_at is null or a.ends_at>now());
  if holders > 0 then
    raise exception 'Package is currently assigned' using errcode='55000',
      detail=jsonb_build_object('count', holders, 'until', case when open_ended then null else holds_until end)::text;
  end if;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.starts_at), '[]'::jsonb) into history
    from public.system_admin_package_assignments a where a.package_id=target_package_id;
  delete from public.system_admin_package_assignments where package_id=target_package_id;
  delete from public.system_admin_packages where package_id=target_package_id;
  insert into public.system_admin_audit(actor_user_id, action, before_state)
    values(actor_user_id, 'package_deleted', old_state || jsonb_build_object('expired_assignments', history));
end
$function$;

revoke all on function public.delete_system_admin_package(uuid,uuid) from public,anon,authenticated;
grant execute on function public.delete_system_admin_package(uuid,uuid) to service_role;
