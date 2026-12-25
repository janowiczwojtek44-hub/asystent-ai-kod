-- Tenant scoped inbox triage for supported communication providers.
do $preflight$
begin
  if to_regclass('public.organizations') is null
    or to_regclass('public.organization_members') is null
    or to_regprocedure('asystent_private.is_org_member(uuid)') is null
    or to_regprocedure('asystent_private.organization_access_is_enabled(uuid)') is null then
    raise exception '0047 requires tenant membership and access foundations';
  end if;
  if to_regclass('public.inbox_categories') is not null or to_regclass('public.inbox_cases') is not null then
    raise exception 'Inbox objects already exist; reconcile migration history';
  end if;
end
$preflight$;

create table public.inbox_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  category_key text not null check (category_key ~ '^[a-z0-9][a-z0-9_-]{0,59}$'),
  name text not null check (char_length(name) between 1 and 100),
  description text not null default '' check (char_length(description) <= 1000),
  priority smallint not null default 50 check (priority between 0 and 100),
  color text not null default '#718096' check (color ~ '^#[0-9A-Fa-f]{6}$'),
  notify_owner boolean not null default false,
  allow_auto_reply boolean not null default false,
  is_system boolean not null default false,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (organization_id, category_key),
  unique (organization_id, id)
);
create index inbox_categories_org_priority_idx on public.inbox_categories(organization_id, priority desc, name);

create table public.inbox_channel_settings (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  channel text not null check (channel in ('gmail','messenger','instagram_dm','facebook_comments','instagram_comments','whatsapp','other_email')),
  mode text not null default 'off' check (mode in ('off','suggest','automatic','selected_categories')),
  selected_categories text[] not null default '{}',
  timezone text not null default 'Europe/Warsaw' check (char_length(timezone) between 1 and 80),
  active_hours jsonb not null default '{"enabled":false,"start":"09:00","end":"17:00","days":[1,2,3,4,5]}'::jsonb
    check (jsonb_typeof(active_hours) = 'object'),
  languages text[] not null default '{"pl"}' check (cardinality(languages) between 1 and 10),
  tone text not null default 'professional' check (char_length(tone) between 1 and 80),
  autonomy text not null default 'low' check (autonomy in ('low','medium','high')),
  forbidden_topics text[] not null default '{}',
  handoff_conditions text[] not null default '{"complaint","unknown_answer","booking_deposit","sensitive_topic"}',
  updated_by uuid references auth.users(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (organization_id, channel)
);

create table public.inbox_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  channel text not null check (channel in ('gmail','messenger','instagram_dm','facebook_comments','instagram_comments','whatsapp','other_email')),
  source_message_id text not null check (char_length(source_message_id) between 1 and 500),
  source_thread_id text check (source_thread_id is null or char_length(source_thread_id) <= 500),
  sender text not null default '' check (char_length(sender) <= 500),
  received_at timestamptz,
  subject text not null default '' check (char_length(subject) <= 500),
  category_keys text[] not null default '{}',
  summary text not null default '' check (char_length(summary) <= 1200),
  important_reason text not null default '' check (char_length(important_reason) <= 800),
  suggested_action text not null default '' check (char_length(suggested_action) <= 800),
  status text not null default 'new' check (status in ('new','in_progress','waiting_customer','waiting_payment','owner_decision','resolved')),
  priority smallint not null default 0 check (priority between 0 and 100),
  ai_paused boolean not null default false,
  reply_draft text check (reply_draft is null or char_length(reply_draft) <= 10000),
  reply_status text not null default 'none' check (reply_status in ('none','suggested','approved','sent','failed','unknown')),
  last_error_code text check (last_error_code is null or char_length(last_error_code) <= 80),
  last_analyzed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, channel, source_message_id),
  unique (organization_id, id)
);
create index inbox_cases_open_idx on public.inbox_cases(organization_id, priority desc, updated_at desc)
  where status <> 'resolved';
create index inbox_cases_source_idx on public.inbox_cases(organization_id, channel, received_at desc);

create table public.inbox_case_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  case_id uuid not null,
  actor_user_id uuid references auth.users(id) on delete restrict,
  event_type text not null check (event_type in ('classified','category_changed','status_changed','handoff','reply_drafted','reply_approved','reply_sent','reply_failed','payment_confirmed')),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now(),
  foreign key (organization_id, case_id) references public.inbox_cases(organization_id,id) on delete restrict
);
create index inbox_case_history_case_idx on public.inbox_case_history(organization_id,case_id,created_at desc);

alter table public.inbox_categories enable row level security;
alter table public.inbox_categories force row level security;
alter table public.inbox_channel_settings enable row level security;
alter table public.inbox_channel_settings force row level security;
alter table public.inbox_cases enable row level security;
alter table public.inbox_cases force row level security;
alter table public.inbox_case_history enable row level security;
alter table public.inbox_case_history force row level security;

revoke all on public.inbox_categories,public.inbox_channel_settings,public.inbox_cases,public.inbox_case_history from public,anon,authenticated,service_role;
grant select,insert,update on public.inbox_categories to authenticated;
grant select,insert,update on public.inbox_channel_settings to authenticated;
grant select,insert,update on public.inbox_cases to authenticated;
grant select,insert on public.inbox_case_history to authenticated;
grant usage,select on sequence public.inbox_case_history_id_seq to authenticated;

create policy inbox_categories_tenant_admin on public.inbox_categories for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=inbox_categories.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=inbox_categories.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));
create policy inbox_channel_settings_tenant_admin on public.inbox_channel_settings for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=inbox_channel_settings.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=inbox_channel_settings.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));
create policy inbox_cases_tenant_member on public.inbox_cases for all to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id))
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy inbox_history_tenant_member_read on public.inbox_case_history for select to authenticated
  using (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id));
create policy inbox_history_tenant_member_insert on public.inbox_case_history for insert to authenticated
  with check (asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
    and actor_user_id=auth.uid());

notify pgrst,'reload schema';
