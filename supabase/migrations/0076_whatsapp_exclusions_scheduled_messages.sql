-- WhatsApp numbers, inbox exclusions (private chats the assistant must not touch)
-- and scheduled outgoing messages. Additive only: new tables, functions and a
-- widened allow-list of history event types. Tenant separation by organization_id,
-- RLS forced on every new table.
do $preflight$
begin
  if to_regclass('public.inbox_cases') is null or to_regprocedure('asystent_private.is_org_member(uuid)') is null
    or to_regprocedure('asystent_private.organization_access_is_enabled(uuid)') is null then
    raise exception '0076 requires the inbox foundations (0047)';
  end if;
end
$preflight$;

-- ---------------------------------------------------------------- exclusions
create table public.inbox_exclusions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  kind text not null check (kind in ('email','domain','phone','contact')),
  value text not null check (char_length(value) between 1 and 320),
  label text not null default '' check (char_length(label) <= 120),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, kind, value)
);
create index inbox_exclusions_org_idx on public.inbox_exclusions(organization_id, kind);

-- ---------------------------------------------------------------- whatsapp
create table public.organization_whatsapp_numbers (
  organization_id uuid primary key references public.organizations(id) on delete restrict,
  phone_number_id text not null unique check (phone_number_id ~ '^[0-9]{5,40}$'),
  waba_id text not null check (waba_id ~ '^[0-9]{5,40}$'),
  display_phone_number text not null default '' check (char_length(display_phone_number) <= 40),
  verified_name text not null default '' check (char_length(verified_name) <= 200),
  connected_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- scheduled messages
create table public.scheduled_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  created_by uuid not null references auth.users(id) on delete restrict,
  channel text not null check (channel in ('gmail','other_email','imap_email','whatsapp','messenger','instagram_dm')),
  case_id uuid,
  recipient text not null default '' check (char_length(recipient) <= 320),
  subject text not null default '' check (char_length(subject) <= 300),
  body text not null check (char_length(body) between 1 and 8000),
  send_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','sending','sent','failed','cancelled')),
  attempts smallint not null default 0 check (attempts between 0 and 10),
  error_code text check (error_code is null or char_length(error_code) <= 80),
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (case_id is not null or char_length(recipient) >= 3),
  foreign key (organization_id, case_id) references public.inbox_cases(organization_id, id) on delete restrict
);
create index scheduled_messages_due_idx on public.scheduled_messages(send_at) where status = 'scheduled';
create index scheduled_messages_org_idx on public.scheduled_messages(organization_id, status, send_at);

-- ---------------------------------------------------------------- RLS
alter table public.inbox_exclusions enable row level security;
alter table public.inbox_exclusions force row level security;
alter table public.organization_whatsapp_numbers enable row level security;
alter table public.organization_whatsapp_numbers force row level security;
alter table public.scheduled_messages enable row level security;
alter table public.scheduled_messages force row level security;

revoke all on public.inbox_exclusions, public.organization_whatsapp_numbers, public.scheduled_messages from public, anon, authenticated, service_role;
grant select, insert, delete on public.inbox_exclusions to authenticated;
grant select on public.organization_whatsapp_numbers to authenticated;
grant select, insert, update on public.scheduled_messages to authenticated;
grant select, insert, update, delete on public.inbox_exclusions, public.organization_whatsapp_numbers, public.scheduled_messages to service_role;

create policy inbox_exclusions_tenant_admin on public.inbox_exclusions for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id = inbox_exclusions.organization_id and m.user_id = auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id = inbox_exclusions.organization_id and m.user_id = auth.uid() and m.role in ('owner','admin')));

create policy whatsapp_numbers_tenant_member_read on public.organization_whatsapp_numbers for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));

create policy scheduled_messages_tenant_admin on public.scheduled_messages for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id = scheduled_messages.organization_id and m.user_id = auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and created_by = auth.uid()
    and exists(select 1 from public.organization_members m where m.organization_id = scheduled_messages.organization_id and m.user_id = auth.uid() and m.role in ('owner','admin')));

-- ---------------------------------------------------------------- history events
alter table public.inbox_case_history drop constraint inbox_case_history_event_type_check;
alter table public.inbox_case_history add constraint inbox_case_history_event_type_check check (event_type in (
  'received','classified','category_changed','priority_changed','status_changed','handoff','reply_drafted','reply_approved',
  'reply_sent','reply_failed','payment_confirmed','reply_scheduled','scheduled_cancelled'));

-- ---------------------------------------------------------------- server functions
-- Claims due scheduled messages for the background sender. A message left in
-- 'sending' for 15 minutes is never re-sent (the provider may have delivered it);
-- it is marked failed with an "unknown outcome" code for the owner to check.
create or replace function public.claim_due_scheduled_messages(batch_size integer default 3)
returns setof public.scheduled_messages language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  update public.scheduled_messages set status = 'failed', error_code = 'send_outcome_unknown', updated_at = now()
    where status = 'sending' and updated_at < now() - interval '15 minutes';
  return query
    update public.scheduled_messages s set status = 'sending', attempts = s.attempts + 1, updated_at = now()
    where s.id in (
      select id from public.scheduled_messages
      where status = 'scheduled' and send_at <= now()
      order by send_at
      limit greatest(1, least(coalesce(batch_size, 3), 10))
      for update skip locked)
    returning s.*;
end
$function$;

create or replace function public.disconnect_whatsapp(target_organization_id uuid, actor_user_id uuid)
returns void language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  if not exists (select 1 from public.organization_members m where m.organization_id = target_organization_id and m.user_id = actor_user_id and m.role in ('owner','admin')) then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;
  delete from asystent_private.integration_oauth_tokens where organization_id = target_organization_id and provider = 'whatsapp';
  delete from public.organization_whatsapp_numbers where organization_id = target_organization_id;
  delete from public.organization_integrations where organization_id = target_organization_id and provider = 'whatsapp';
end
$function$;

revoke all on function public.claim_due_scheduled_messages(integer) from public, anon, authenticated;
revoke all on function public.disconnect_whatsapp(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_due_scheduled_messages(integer) to service_role;
grant execute on function public.disconnect_whatsapp(uuid, uuid) to service_role;

notify pgrst, 'reload schema';
