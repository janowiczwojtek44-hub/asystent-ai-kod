do $preflight$
begin
  if to_regclass('public.organizations') is null or to_regclass('public.organization_members') is null
    or to_regprocedure('asystent_private.is_org_member(uuid)') is null
    or to_regprocedure('asystent_private.organization_access_is_enabled(uuid)') is null then
    raise exception '0028 requires tenant and access migrations';
  end if;
end
$preflight$;

create table public.organization_ad_groups (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  name text not null check(char_length(name) between 1 and 160),
  facebook_url text not null check(char_length(facebook_url) between 16 and 500
    and facebook_url ~ '^https://(www\.)?facebook\.com/groups/[A-Za-z0-9._-]+/?$'),
  category text not null default '' check(char_length(category)<=120),
  location text not null default '' check(char_length(location)<=160),
  description text not null default '' check(char_length(description)<=1200),
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(organization_id,id)
);
create index organization_ad_groups_active_idx on public.organization_ad_groups(organization_id,name) where is_active;

create table public.organization_ad_drafts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete restrict,
  group_id uuid,
  title text not null default '' check(char_length(title)<=160),
  body text not null check(char_length(body) between 1 and 10000),
  body_fingerprint text generated always as (md5(lower(btrim(body)))) stored,
  status text not null default 'draft' check(status in ('draft','copied','archived')),
  created_by uuid references auth.users(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (organization_id,group_id) references public.organization_ad_groups(organization_id,id) on delete restrict,
  check ((status='archived' and archived_at is not null) or (status<>'archived' and archived_at is null)),
  unique(organization_id,id)
);
create unique index organization_ad_drafts_duplicate_guard_idx
  on public.organization_ad_drafts(organization_id,group_id,body_fingerprint)
  where group_id is not null and status<>'archived';
create index organization_ad_drafts_org_updated_idx on public.organization_ad_drafts(organization_id,updated_at desc);

create table public.organization_ad_draft_history (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete restrict,
  draft_id uuid not null,
  action text not null check(action in ('created','updated','archived','copied')),
  before_body text,
  after_body text not null,
  actor_user_id uuid references auth.users(id) on delete restrict,
  happened_at timestamptz not null default now(),
  foreign key(organization_id,draft_id) references public.organization_ad_drafts(organization_id,id) on delete restrict
);
create index organization_ad_draft_history_idx on public.organization_ad_draft_history(organization_id,draft_id,happened_at desc);

alter table public.organization_ad_groups enable row level security;
alter table public.organization_ad_groups force row level security;
alter table public.organization_ad_drafts enable row level security;
alter table public.organization_ad_drafts force row level security;
alter table public.organization_ad_draft_history enable row level security;
alter table public.organization_ad_draft_history force row level security;
revoke all on public.organization_ad_groups,public.organization_ad_drafts,public.organization_ad_draft_history from public,anon,authenticated,service_role;
grant select on public.organization_ad_groups,public.organization_ad_drafts to authenticated;
grant insert(organization_id,name,facebook_url,category,location,description,created_by) on public.organization_ad_groups to authenticated;
grant update(name,facebook_url,category,location,description,is_active,updated_at) on public.organization_ad_groups to authenticated;
grant insert(organization_id,group_id,title,body,created_by) on public.organization_ad_drafts to authenticated;
grant update(title,body,status,updated_at,archived_at) on public.organization_ad_drafts to authenticated;
grant select on public.organization_ad_draft_history to authenticated;

create policy organization_ad_groups_owner_manage on public.organization_ad_groups for all to authenticated
using(asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
  and exists(select 1 from public.organization_members m where m.organization_id=organization_ad_groups.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
with check(asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
  and exists(select 1 from public.organization_members m where m.organization_id=organization_ad_groups.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));
create policy organization_ad_drafts_owner_manage on public.organization_ad_drafts for all to authenticated
using(asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
  and exists(select 1 from public.organization_members m where m.organization_id=organization_ad_drafts.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')))
with check(asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
  and exists(select 1 from public.organization_members m where m.organization_id=organization_ad_drafts.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));
create policy organization_ad_draft_history_owner_read on public.organization_ad_draft_history for select to authenticated
using(asystent_private.is_org_member(organization_id) and asystent_private.organization_access_is_enabled(organization_id)
  and exists(select 1 from public.organization_members m where m.organization_id=organization_ad_draft_history.organization_id and m.user_id=auth.uid() and m.role in ('owner','admin')));

create function public.audit_organization_ad_draft_change()
returns trigger language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare event_action text;
begin
  if tg_op='INSERT' then event_action:='created';
  elsif old.status<>'archived' and new.status='archived' then event_action:='archived';
  elsif old.status<>'copied' and new.status='copied' then event_action:='copied';
  else event_action:='updated'; end if;
  insert into public.organization_ad_draft_history(organization_id,draft_id,action,before_body,after_body,actor_user_id)
    values(new.organization_id,new.id,event_action,case when tg_op='INSERT' then null else old.body end,new.body,auth.uid());
  return new;
end
$function$;
revoke all on function public.audit_organization_ad_draft_change() from public,anon,authenticated,service_role;
create trigger organization_ad_draft_audit after insert or update on public.organization_ad_drafts
  for each row execute function public.audit_organization_ad_draft_change();
notify pgrst,'reload schema';
