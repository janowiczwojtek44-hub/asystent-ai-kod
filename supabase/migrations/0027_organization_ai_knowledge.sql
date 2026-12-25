do $preflight$
begin
  if to_regclass('public.organizations') is null or to_regclass('public.organization_members') is null
    or to_regprocedure('asystent_private.is_org_member(uuid)') is null
    or to_regprocedure('asystent_private.organization_access_is_enabled(uuid)') is null then
    raise exception '0027 requires organization membership and access migrations';
  end if;
end
$preflight$;

create table public.organization_ai_knowledge (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  title text not null check (char_length(title) between 1 and 160),
  content text not null check (char_length(content) between 1 and 4000),
  applies_to text[] not null default array['general']::text[]
    check (cardinality(applies_to) between 1 and 10 and applies_to <@ array['general','facebook','instagram','linkedin','google_business','gmail','messenger','whatsapp','calendar']::text[]),
  applies_when text not null default '' check (char_length(applies_when) <= 500),
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete restrict,
  updated_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  check (valid_until is null or valid_until > valid_from),
  check ((is_active and archived_at is null) or (not is_active and archived_at is not null)),
  unique (organization_id,id)
);
create index organization_ai_knowledge_active_idx
  on public.organization_ai_knowledge(organization_id,updated_at desc)
  where is_active=true;

create table public.organization_ai_knowledge_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  knowledge_id uuid not null,
  action text not null check(action in ('created','updated','archived')),
  before_state jsonb,
  after_state jsonb not null,
  actor_user_id uuid references auth.users(id) on delete restrict,
  happened_at timestamptz not null default now(),
  foreign key (organization_id,knowledge_id) references public.organization_ai_knowledge(organization_id,id) on delete restrict
);
create index organization_ai_knowledge_history_idx
  on public.organization_ai_knowledge_history(organization_id,knowledge_id,happened_at desc);

alter table public.organization_ai_knowledge enable row level security;
alter table public.organization_ai_knowledge force row level security;
alter table public.organization_ai_knowledge_history enable row level security;
alter table public.organization_ai_knowledge_history force row level security;
revoke all on public.organization_ai_knowledge,public.organization_ai_knowledge_history from public,anon,authenticated,service_role;
grant select on public.organization_ai_knowledge to authenticated;
grant insert (organization_id,title,content,applies_to,applies_when,valid_from,valid_until,created_by)
  on public.organization_ai_knowledge to authenticated;
grant update (title,content,applies_to,applies_when,valid_from,valid_until,is_active,updated_by,updated_at,archived_at)
  on public.organization_ai_knowledge to authenticated;
grant select on public.organization_ai_knowledge_history to authenticated;

create policy organization_ai_knowledge_owner_manage on public.organization_ai_knowledge
  for all to authenticated
  using (asystent_private.is_org_member(organization_id)
    and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=organization_ai_knowledge.organization_id
      and m.user_id=auth.uid() and m.role in ('owner','admin')))
  with check (asystent_private.is_org_member(organization_id)
    and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=organization_ai_knowledge.organization_id
      and m.user_id=auth.uid() and m.role in ('owner','admin')));
create policy organization_ai_knowledge_history_read on public.organization_ai_knowledge_history
  for select to authenticated using (asystent_private.is_org_member(organization_id)
    and asystent_private.organization_access_is_enabled(organization_id)
    and exists(select 1 from public.organization_members m where m.organization_id=organization_ai_knowledge_history.organization_id
      and m.user_id=auth.uid() and m.role in ('owner','admin')));

create function public.audit_organization_ai_knowledge_change()
returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare before_json jsonb;
declare after_json jsonb;
declare change_action text;
begin
  if tg_op='INSERT' then
    change_action:='created'; before_json:=null;
    after_json:=to_jsonb(new)-'created_by'-'updated_by';
  else
    change_action:=case when old.is_active and not new.is_active then 'archived' else 'updated' end;
    before_json:=to_jsonb(old)-'created_by'-'updated_by';
    after_json:=to_jsonb(new)-'created_by'-'updated_by';
  end if;
  insert into public.organization_ai_knowledge_history(organization_id,knowledge_id,action,before_state,after_state,actor_user_id)
  values(new.organization_id,new.id,change_action,before_json,after_json,auth.uid());
  return new;
end
$function$;
revoke all on function public.audit_organization_ai_knowledge_change() from public,anon,authenticated,service_role;
create trigger organization_ai_knowledge_audit after insert or update on public.organization_ai_knowledge
  for each row execute function public.audit_organization_ai_knowledge_change();
notify pgrst,'reload schema';
