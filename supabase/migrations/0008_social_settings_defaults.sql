-- Repair social draft persistence and initialize settings for future tenants.
-- Additive only: does not remove or rewrite existing organization data.
do $preflight$
begin
  if to_regclass('public.organizations') is null
     or to_regclass('public.organization_social_settings') is null
     or to_regclass('public.social_post_versions') is null then
    raise exception '0008 requires the organization and social-content tables from 0007';
  end if;
  if to_regprocedure('public.ensure_organization_social_settings()') is not null
     or exists (
       select 1 from pg_trigger
       where tgrelid = 'public.organizations'::regclass
         and tgname = 'on_organization_created_social_settings'
         and not tgisinternal
     ) then
    raise exception '0008 social-settings trigger already exists; inspect it before applying';
  end if;
end
$preflight$;

-- The SECURITY INVOKER RPCs append versions within the authenticated user's
-- tenant; the table's INSERT RLS policy still requires membership and actor ID.
grant insert on public.social_post_versions to authenticated;

-- 0007 populated organizations that existed at migration time. Fill any gap
-- without changing a pre-existing settings row.
insert into public.organization_social_settings(organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;

create function public.ensure_organization_social_settings()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  insert into public.organization_social_settings(organization_id)
  values (new.id)
  on conflict (organization_id) do nothing;
  return new;
end;
$function$;

create trigger on_organization_created_social_settings
after insert on public.organizations
for each row execute function public.ensure_organization_social_settings();

revoke all on function public.ensure_organization_social_settings() from public, anon, authenticated;
comment on function public.ensure_organization_social_settings() is
  'Creates default social settings for each new organization; invoked only by the organizations trigger.';
