do $preflight$
begin
  if to_regclass('public.organization_integrations') is null
    or to_regclass('asystent_private.integration_oauth_tokens') is null
    or not exists (select 1 from pg_constraint where conrelid = 'public.organization_integrations'::regclass and conname = 'organization_integrations_provider_check' and contype = 'c') then
    raise exception '0019 requires the integration vault and provider constraint';
  end if;
  if exists (select 1 from public.organization_integrations where provider not in ('google_calendar','meta')) then
    raise exception 'Unexpected integration provider exists; reconcile before applying 0019';
  end if;
end
$preflight$;

alter table public.organization_integrations drop constraint organization_integrations_provider_check;
alter table public.organization_integrations add constraint organization_integrations_provider_check
  check (provider in ('google_calendar','google_gmail','meta'));

create function public.store_google_gmail_tokens(
  target_organization_id uuid, actor_user_id uuid, account_email text,
  encrypted_token_bundle text, token_expires_at timestamptz
) returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if target_organization_id is null or actor_user_id is null or encrypted_token_bundle is null
    or length(encrypted_token_bundle) > 20000 or length(coalesce(account_email, '')) not between 3 and 254 then
    raise exception 'Invalid Gmail integration data' using errcode = '22023';
  end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  insert into public.organization_integrations(organization_id,provider,provider_account_email,connected_at,token_expires_at,connection_status)
  values (target_organization_id,'google_gmail',lower(trim(account_email)),now(),token_expires_at,'connected')
  on conflict (organization_id,provider) do update set provider_account_email = excluded.provider_account_email,
    connected_at = now(), token_expires_at = excluded.token_expires_at, connection_status = 'connected';
  insert into asystent_private.integration_oauth_tokens(organization_id,provider,encrypted_tokens,updated_at)
  values (target_organization_id,'google_gmail',encrypted_token_bundle,now())
  on conflict (organization_id,provider) do update set encrypted_tokens = excluded.encrypted_tokens, updated_at = now();
end
$function$;

create function public.get_google_gmail_token_bundle(target_organization_id uuid, actor_user_id uuid)
returns text language plpgsql security definer set search_path = pg_catalog, public
as $function$
declare token_bundle text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  select t.encrypted_tokens into token_bundle from asystent_private.integration_oauth_tokens t
  join public.organization_integrations i using (organization_id,provider)
  where t.organization_id = target_organization_id and t.provider = 'google_gmail' and i.connection_status = 'connected';
  if token_bundle is null then raise exception 'Gmail is not connected' using errcode = 'P0002'; end if;
  return token_bundle;
end
$function$;

create function public.refresh_google_gmail_tokens(
  target_organization_id uuid, actor_user_id uuid,
  encrypted_token_bundle text, token_expires_at timestamptz
) returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  update asystent_private.integration_oauth_tokens set encrypted_tokens = encrypted_token_bundle, updated_at = now()
  where organization_id = target_organization_id and provider = 'google_gmail';
  if not found then raise exception 'Gmail token bundle not found' using errcode = 'P0002'; end if;
  update public.organization_integrations set token_expires_at = $4,
    connection_status = 'connected'
  where organization_id = target_organization_id and provider = 'google_gmail';
end
$function$;

create function public.set_google_gmail_connection_status(target_organization_id uuid, actor_user_id uuid, new_status text)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if new_status not in ('connected','reauthorization_required','error') then raise exception 'Invalid connection status' using errcode = '22023'; end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  update public.organization_integrations set connection_status = new_status
  where organization_id = target_organization_id and provider = 'google_gmail';
end
$function$;

create function public.disconnect_google_gmail(target_organization_id uuid, actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  delete from asystent_private.integration_oauth_tokens where organization_id = target_organization_id and provider = 'google_gmail';
  delete from public.organization_integrations where organization_id = target_organization_id and provider = 'google_gmail';
end
$function$;

revoke all on function public.store_google_gmail_tokens(uuid,uuid,text,text,timestamptz) from public, anon, authenticated;
revoke all on function public.get_google_gmail_token_bundle(uuid,uuid) from public, anon, authenticated;
revoke all on function public.refresh_google_gmail_tokens(uuid,uuid,text,timestamptz) from public, anon, authenticated;
revoke all on function public.set_google_gmail_connection_status(uuid,uuid,text) from public, anon, authenticated;
revoke all on function public.disconnect_google_gmail(uuid,uuid) from public, anon, authenticated;
grant execute on function public.store_google_gmail_tokens(uuid,uuid,text,text,timestamptz) to service_role;
grant execute on function public.get_google_gmail_token_bundle(uuid,uuid) to service_role;
grant execute on function public.refresh_google_gmail_tokens(uuid,uuid,text,timestamptz) to service_role;
grant execute on function public.set_google_gmail_connection_status(uuid,uuid,text) to service_role;
grant execute on function public.disconnect_google_gmail(uuid,uuid) to service_role;
notify pgrst, 'reload schema';
