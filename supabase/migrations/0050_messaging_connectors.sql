-- Additive metadata and encrypted-token access for Outlook and WhatsApp;
-- Meta continues to use the existing encrypted Meta token bundle.
do $preflight$
begin
  if to_regclass('public.organization_integrations') is null
    or to_regclass('asystent_private.integration_oauth_tokens') is null
    or to_regclass('public.inbox_cases') is null
    or to_regclass('public.inbox_case_history') is null then
    raise exception '0050 requires integration vault and intelligent inbox migrations';
  end if;
  if not exists(select 1 from pg_constraint where conrelid='public.organization_integrations'::regclass and conname='organization_integrations_provider_check') then
    raise exception '0050 cannot find provider allow-list';
  end if;
  if to_regclass('public.organization_whatsapp_accounts') is not null then
    raise exception 'WhatsApp metadata already exists; reconcile migration history';
  end if;
  if to_regclass('public.organization_ai_knowledge') is null
    or not exists(select 1 from pg_constraint where conrelid=to_regclass('public.organization_ai_knowledge') and conname='organization_ai_knowledge_applies_to_check') then
    raise exception '0050 requires the organization knowledge channel constraint';
  end if;
end
$preflight$;

alter table public.organization_integrations drop constraint organization_integrations_provider_check;
alter table public.organization_integrations add constraint organization_integrations_provider_check
  check (provider in ('google_calendar','google_gmail','meta','microsoft_outlook','whatsapp'));

alter table public.inbox_cases add column message_body text not null default '' check (char_length(message_body) <= 20000);
alter table public.inbox_cases add column source_account_id text check (source_account_id is null or char_length(source_account_id) <= 100);
alter table public.inbox_case_history drop constraint inbox_case_history_event_type_check;
alter table public.inbox_case_history add constraint inbox_case_history_event_type_check
  check (event_type in ('received','classified','category_changed','priority_changed','status_changed','handoff','reply_drafted','reply_approved','reply_sent','reply_failed','payment_confirmed'));
alter table public.organization_ai_knowledge drop constraint organization_ai_knowledge_applies_to_check;
alter table public.organization_ai_knowledge add constraint organization_ai_knowledge_applies_to_check check (
  cardinality(applies_to) between 1 and 10 and applies_to <@ array[
    'general','facebook','instagram','linkedin','google_business','gmail','messenger','whatsapp','calendar',
    'instagram_dm','facebook_comments','instagram_comments','other_email','outlook'
  ]::text[]
);

create table public.organization_whatsapp_accounts (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  phone_number_id text not null check (phone_number_id ~ '^[0-9]{1,40}$'),
  whatsapp_business_account_id text not null check (whatsapp_business_account_id ~ '^[0-9]{1,40}$'),
  display_phone_number text not null default '' check (char_length(display_phone_number) <= 80),
  verified_name text not null default '' check (char_length(verified_name) <= 200),
  webhook_subscribed boolean not null default false,
  updated_at timestamptz not null default now(),
  unique (phone_number_id)
);
alter table public.organization_whatsapp_accounts enable row level security;
alter table public.organization_whatsapp_accounts force row level security;
revoke all on public.organization_whatsapp_accounts from public,anon,authenticated,service_role;
grant select on public.organization_whatsapp_accounts to authenticated;
grant select,insert,update on public.organization_whatsapp_accounts to service_role;
grant select,insert,update on public.inbox_cases to service_role;
grant select,insert on public.inbox_case_history to service_role;
create policy organization_whatsapp_accounts_admin_read on public.organization_whatsapp_accounts for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=organization_whatsapp_accounts.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));

create function public.store_inbox_provider_connection(
  target_organization_id uuid, actor_user_id uuid, target_provider text,
  account_name text, account_email text, encrypted_token_bundle text, token_expires_at timestamptz
) returns void language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if target_provider not in ('microsoft_outlook','whatsapp') or target_organization_id is null or actor_user_id is null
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

create function public.get_inbox_provider_token_bundle(target_organization_id uuid,actor_user_id uuid,target_provider text)
returns text language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare token_bundle text;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode='42501'; end if;
  if target_provider not in ('microsoft_outlook','whatsapp') then raise exception 'Unsupported inbox provider' using errcode='22023'; end if;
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
notify pgrst,'reload schema';
