-- Additional mailboxes over IMAP/SMTP (Yahoo, WP, Onet, Interia, o2, iCloud,
-- Zoho, any provider). Additive: allow-lists are widened, nothing is removed.
-- Credentials are stored only as the server-encrypted bundle in the existing
-- private token vault, readable through the existing service-role function.
do $preflight$
begin
  if to_regprocedure('public.store_inbox_provider_connection(uuid,uuid,text,text,text,text,timestamptz)') is null
    or to_regprocedure('public.get_inbox_provider_token_bundle(uuid,uuid,text)') is null then
    raise exception '0066 requires messaging connectors (0050)';
  end if;
end
$preflight$;

alter table public.inbox_cases drop constraint inbox_cases_channel_check;
alter table public.inbox_cases add constraint inbox_cases_channel_check
  check (channel in ('gmail','messenger','instagram_dm','facebook_comments','instagram_comments','whatsapp','other_email','imap_email'));
alter table public.inbox_channel_settings drop constraint inbox_channel_settings_channel_check;
alter table public.inbox_channel_settings add constraint inbox_channel_settings_channel_check
  check (channel in ('gmail','messenger','instagram_dm','facebook_comments','instagram_comments','whatsapp','other_email','imap_email'));
alter table public.organization_integrations drop constraint organization_integrations_provider_check;
alter table public.organization_integrations add constraint organization_integrations_provider_check
  check (provider in ('google_calendar','google_gmail','meta','microsoft_outlook','whatsapp','imap_mail'));
alter table public.organization_integrations add column if not exists last_synced_at timestamptz;

alter table public.organization_ai_knowledge drop constraint organization_ai_knowledge_applies_to_check;
alter table public.organization_ai_knowledge add constraint organization_ai_knowledge_applies_to_check check (
  cardinality(applies_to) between 1 and 10 and applies_to <@ array[
    'general','facebook','instagram','linkedin','google_business','gmail','messenger','whatsapp','calendar',
    'instagram_dm','facebook_comments','instagram_comments','other_email','outlook','imap_email'
  ]::text[]
);

create or replace function public.store_inbox_provider_connection(
  target_organization_id uuid, actor_user_id uuid, target_provider text,
  account_name text, account_email text, encrypted_token_bundle text, token_expires_at timestamptz
) returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if target_provider not in ('microsoft_outlook','whatsapp','imap_mail') or target_organization_id is null or actor_user_id is null
    or encrypted_token_bundle is null or length(encrypted_token_bundle) not between 40 and 20000
    or length(coalesce(account_name,'')) > 200 or length(coalesce(account_email,'')) > 254 then
    raise exception 'Invalid inbox provider configuration' using errcode='22023';
  end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode='42501';
  end if;
  insert into public.organization_integrations(organization_id,provider,provider_account_name,provider_account_email,connected_at,token_expires_at,connection_status)
  values(target_organization_id,target_provider,left(trim(account_name),200),left(lower(trim(account_email)),254),now(),token_expires_at,'connected')
  on conflict(organization_id,provider) do update set provider_account_name=excluded.provider_account_name,
    provider_account_email=excluded.provider_account_email,connected_at=now(),token_expires_at=excluded.token_expires_at,connection_status='connected';
  insert into asystent_private.integration_oauth_tokens(organization_id,provider,encrypted_tokens,updated_at)
  values(target_organization_id,target_provider,encrypted_token_bundle,now())
  on conflict(organization_id,provider) do update set encrypted_tokens=excluded.encrypted_tokens,updated_at=now();
end
$function$;

create or replace function public.get_inbox_provider_token_bundle(target_organization_id uuid,actor_user_id uuid,target_provider text)
returns text language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare token_bundle text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if target_provider not in ('microsoft_outlook','whatsapp','imap_mail') then raise exception 'Unsupported inbox provider' using errcode='22023'; end if;
  if not exists(select 1 from public.organization_members m where m.organization_id=target_organization_id and m.user_id=actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode='42501';
  end if;
  select t.encrypted_tokens into token_bundle from asystent_private.integration_oauth_tokens t
  join public.organization_integrations i using(organization_id,provider)
  where t.organization_id=target_organization_id and t.provider=target_provider and i.connection_status='connected';
  if token_bundle is null then raise exception 'Inbox provider is not connected' using errcode='P0002'; end if;
  return token_bundle;
end
$function$;


revoke all on function public.store_inbox_provider_connection(uuid,uuid,text,text,text,text,timestamptz) from public,anon,authenticated;
revoke all on function public.get_inbox_provider_token_bundle(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.store_inbox_provider_connection(uuid,uuid,text,text,text,text,timestamptz) to service_role;
grant execute on function public.get_inbox_provider_token_bundle(uuid,uuid,text) to service_role;
-- Disconnect an IMAP mailbox (mirrors disconnect_google_gmail).
create or replace function public.disconnect_imap_mailbox(target_organization_id uuid, actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  delete from asystent_private.integration_oauth_tokens where organization_id = target_organization_id and provider = 'imap_mail';
  delete from public.organization_integrations where organization_id = target_organization_id and provider = 'imap_mail';
end
$function$;
revoke all on function public.disconnect_imap_mailbox(uuid,uuid) from public,anon,authenticated;
grant execute on function public.disconnect_imap_mailbox(uuid,uuid) to service_role;
notify pgrst,'reload schema';
