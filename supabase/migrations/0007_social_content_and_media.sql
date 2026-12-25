-- Tenant-scoped content drafts, history, media metadata, and organization settings.

do $preflight$
begin
  if to_regclass('public.organizations') is null
    or to_regclass('public.organization_members') is null
    or to_regclass('public.business_profiles') is null
    or to_regprocedure('asystent_private.is_org_member(uuid)') is null then
    raise exception '0007 requires the verified 0001-0006 tenant foundation';
  end if;
  if to_regclass('public.social_posts') is not null
    or to_regclass('public.social_post_versions') is not null
    or to_regclass('public.social_media_assets') is not null then
    raise exception '0007 found an existing social content object; reconcile before applying';
  end if;
end
$preflight$;

create table public.organization_social_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  publication_mode text not null default 'manual' check (publication_mode in ('automatic','approval','manual')),
  platform_modes jsonb not null default '{}'::jsonb check (jsonb_typeof(platform_modes) = 'object'),
  timezone text not null default 'UTC',
  posts_per_week smallint not null default 3 check (posts_per_week between 0 and 50),
  generation_days smallint[] not null default '{}',
  generation_times time[] not null default '{}',
  publication_days smallint[] not null default '{}',
  publication_times time[] not null default '{}',
  platforms text[] not null default '{}',
  categories text[] not null default '{}',
  communication_style text not null default '',
  automation_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);

create table public.social_posts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 10000),
  platform text not null check (platform in ('instagram','facebook','linkedin','google_business')),
  status text not null default 'draft' check (status in ('draft','pending_approval','approved','scheduled','publishing','published','rejected','failed')),
  scheduled_at timestamptz,
  source text not null default 'manual' check (source in ('manual','scheduled_ai','ai_generation','ai_revision')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  provider_post_id text,
  last_error text,
  unique (organization_id, id)
);
create index social_posts_org_status_schedule_idx on public.social_posts(organization_id, status, scheduled_at);
create index social_posts_org_created_idx on public.social_posts(organization_id, created_at desc);

create table public.social_post_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  post_id uuid not null,
  body text not null,
  platform text not null,
  source text not null check (source in ('manual','ai_generation','ai_revision','status_change')),
  instruction text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, post_id) references public.social_posts(organization_id, id) on delete cascade
);
create index social_post_versions_post_created_idx on public.social_post_versions(organization_id, post_id, created_at desc);

create table public.social_media_assets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime')),
  byte_size bigint not null check (byte_size > 0 and byte_size <= 104857600),
  description text not null default '' check (char_length(description) <= 1000),
  categories text[] not null default '{}',
  tags text[] not null default '{}',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, id)
);
create index social_media_assets_org_created_idx on public.social_media_assets(organization_id, created_at desc);

create table public.social_post_media (
  organization_id uuid not null,
  post_id uuid not null,
  asset_id uuid not null,
  position smallint not null default 0 check (position >= 0),
  primary key (organization_id, post_id, asset_id),
  foreign key (organization_id, post_id) references public.social_posts(organization_id, id) on delete cascade,
  foreign key (organization_id, asset_id) references public.social_media_assets(organization_id, id) on delete cascade
);

create table public.social_publications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  post_id uuid not null,
  platform text not null,
  status text not null check (status in ('queued','publishing','published','failed')),
  idempotency_key uuid not null default gen_random_uuid(),
  provider_post_id text,
  error_code text,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key (organization_id, post_id) references public.social_posts(organization_id, id) on delete cascade,
  unique (organization_id, idempotency_key)
);

create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  operation text not null check (operation in ('generation','revision')),
  model text not null,
  input_tokens integer not null default 0 check (input_tokens >= 0),
  output_tokens integer not null default 0 check (output_tokens >= 0),
  estimated_cost_usd numeric(12,6) not null default 0 check (estimated_cost_usd >= 0),
  status text not null check (status in ('succeeded','failed')),
  error_code text,
  created_at timestamptz not null default now()
);
create index ai_usage_org_created_idx on public.ai_usage(organization_id, created_at desc);

insert into public.organization_social_settings(organization_id)
select id from public.organizations on conflict do nothing;

alter table public.organization_social_settings enable row level security;
alter table public.organization_social_settings force row level security;
alter table public.social_posts enable row level security;
alter table public.social_posts force row level security;
alter table public.social_post_versions enable row level security;
alter table public.social_post_versions force row level security;
alter table public.social_media_assets enable row level security;
alter table public.social_media_assets force row level security;
alter table public.social_post_media enable row level security;
alter table public.social_post_media force row level security;
alter table public.social_publications enable row level security;
alter table public.social_publications force row level security;
alter table public.ai_usage enable row level security;
alter table public.ai_usage force row level security;

revoke all on public.organization_social_settings, public.social_posts, public.social_post_versions,
  public.social_media_assets, public.social_post_media, public.social_publications, public.ai_usage
from public, anon, authenticated;
grant select on public.organization_social_settings, public.social_posts, public.social_post_versions,
  public.social_media_assets, public.social_post_media, public.social_publications to authenticated;
grant insert, update on public.organization_social_settings to authenticated;
grant insert on public.social_posts to authenticated;
grant update (body, platform, updated_at) on public.social_posts to authenticated;
grant insert, delete on public.social_media_assets to authenticated;
grant update (description, categories, tags) on public.social_media_assets to authenticated;
grant insert, update, delete on public.social_post_media to authenticated;
grant select on public.ai_usage to authenticated;

create policy social_settings_member_read on public.organization_social_settings for select to authenticated
  using (asystent_private.is_org_member(organization_id));
create policy social_settings_admin_manage on public.organization_social_settings for all to authenticated
  using (exists (select 1 from public.organization_members m where m.organization_id = organization_social_settings.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')))
  with check (exists (select 1 from public.organization_members m where m.organization_id = organization_social_settings.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')));
create policy social_posts_member_read on public.social_posts for select to authenticated
  using (asystent_private.is_org_member(organization_id));
create policy social_posts_member_create on public.social_posts for insert to authenticated
  with check (asystent_private.is_org_member(organization_id) and created_by = (select auth.uid()) and status in ('draft','pending_approval'));
create policy social_posts_member_edit_draft on public.social_posts for update to authenticated
  using (asystent_private.is_org_member(organization_id) and status in ('draft','pending_approval'))
  with check (asystent_private.is_org_member(organization_id) and status in ('draft','pending_approval'));
create policy social_posts_admin_status on public.social_posts for update to authenticated
  using (status in ('draft','pending_approval','approved','rejected') and exists (select 1 from public.organization_members m where m.organization_id = social_posts.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')))
  with check (status in ('draft','pending_approval','approved','rejected') and asystent_private.is_org_member(organization_id));
create policy social_versions_member_read on public.social_post_versions for select to authenticated
  using (asystent_private.is_org_member(organization_id));
create policy social_versions_member_append on public.social_post_versions for insert to authenticated
  with check (asystent_private.is_org_member(organization_id) and created_by = (select auth.uid()));
create policy social_assets_member_read on public.social_media_assets for select to authenticated
  using (asystent_private.is_org_member(organization_id));
create policy social_assets_member_upload on public.social_media_assets for insert to authenticated
  with check (asystent_private.is_org_member(organization_id) and created_by = (select auth.uid()));
create policy social_assets_member_update on public.social_media_assets for update to authenticated
  using (asystent_private.is_org_member(organization_id))
  with check (asystent_private.is_org_member(organization_id));
create policy social_assets_member_delete on public.social_media_assets for delete to authenticated
  using (asystent_private.is_org_member(organization_id));
create policy social_post_media_member_manage on public.social_post_media for all to authenticated
  using (asystent_private.is_org_member(organization_id))
  with check (asystent_private.is_org_member(organization_id));
create policy social_publications_member_read on public.social_publications for select to authenticated
  using (asystent_private.is_org_member(organization_id));
create policy ai_usage_admin_read on public.ai_usage for select to authenticated
  using (exists (select 1 from public.organization_members m where m.organization_id = ai_usage.organization_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')));

-- Atomic post creation and version append. SECURITY INVOKER keeps table grants
-- and RLS in force; no publisher is implemented by this migration.
create function public.create_social_post(
  target_organization_id uuid, post_body text, target_platform text, post_source text default 'manual'
) returns uuid language plpgsql security invoker set search_path = public, pg_temp as $$
declare new_post_id uuid; initial_status text;
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;
  if char_length(trim(post_body)) not between 1 and 10000
    or target_platform not in ('instagram','facebook','linkedin','google_business')
    or post_source not in ('manual','scheduled_ai','ai_generation','ai_revision') then
    raise exception 'Invalid post data' using errcode = '22023';
  end if;
  select case when s.publication_mode = 'approval' then 'pending_approval' else 'draft' end
    into initial_status from public.organization_social_settings s
    where s.organization_id = target_organization_id;
  insert into public.social_posts(organization_id, body, platform, status, source, created_by)
    values (target_organization_id, trim(post_body), target_platform, coalesce(initial_status, 'draft'), post_source, auth.uid())
    returning id into new_post_id;
  insert into public.social_post_versions(organization_id, post_id, body, platform, source, created_by)
    values (target_organization_id, new_post_id, trim(post_body), target_platform,
      case when post_source in ('scheduled_ai','ai_generation') then 'ai_generation' when post_source = 'ai_revision' then 'ai_revision' else 'manual' end,
      auth.uid());
  return new_post_id;
end;
$$;
revoke all on function public.create_social_post(uuid,text,text,text) from public, anon;
grant execute on function public.create_social_post(uuid,text,text,text) to authenticated;

create function public.save_social_post(
  target_organization_id uuid, target_post_id uuid, post_body text, target_platform text,
  version_source text default 'manual', revision_instruction text default null
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not asystent_private.is_org_member(target_organization_id) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;
  if char_length(trim(post_body)) not between 1 and 10000
    or target_platform not in ('instagram','facebook','linkedin','google_business')
    or version_source not in ('manual','ai_generation','ai_revision') then
    raise exception 'Invalid post data' using errcode = '22023';
  end if;
  update public.social_posts p set body = trim(post_body), platform = target_platform, updated_at = now()
    where p.organization_id = target_organization_id and p.id = target_post_id
      and p.status in ('draft','pending_approval');
  if not found then raise exception 'Editable post not found' using errcode = 'P0002'; end if;
  insert into public.social_post_versions(organization_id, post_id, body, platform, source, instruction, created_by)
    values (target_organization_id, target_post_id, trim(post_body), target_platform, version_source,
      nullif(left(trim(coalesce(revision_instruction, '')), 1000), ''), auth.uid());
end;
$$;
revoke all on function public.save_social_post(uuid,uuid,text,text,text,text) from public, anon;
grant execute on function public.save_social_post(uuid,uuid,text,text,text,text) to authenticated;

create function public.set_social_post_status(
  target_organization_id uuid, target_post_id uuid, next_status text
) returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare actor_role text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select m.role into actor_role from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = auth.uid();
  if actor_role is null then raise exception 'Organization membership required' using errcode = '42501'; end if;
  if next_status not in ('approved','rejected','draft') then raise exception 'Invalid status' using errcode = '22023'; end if;
  if next_status in ('approved','rejected') and actor_role not in ('owner','admin') then
    raise exception 'Owner or administrator required' using errcode = '42501';
  end if;
  update public.social_posts p set status = next_status, updated_at = now()
    where p.organization_id = target_organization_id and p.id = target_post_id
      and p.status in ('draft','pending_approval','approved','rejected');
  if not found then raise exception 'Post not found' using errcode = 'P0002'; end if;
end;
$$;
revoke all on function public.set_social_post_status(uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.set_social_post_status(uuid,uuid,text) to authenticated;

do $storage$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise exception 'Supabase Storage is unavailable; configure Storage before applying 0007';
  end if;
  if exists (select 1 from storage.buckets where id = 'organization-media') then
    raise exception 'Storage bucket organization-media already exists; reconcile before applying 0007';
  end if;
end
$storage$;
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('organization-media', 'organization-media', false, 104857600,
  array['image/jpeg','image/png','image/webp','image/gif','video/mp4','video/quicktime']);
create policy organization_media_member_read on storage.objects for select to authenticated
  using (bucket_id = 'organization-media' and case when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then asystent_private.is_org_member(((storage.foldername(name))[1])::uuid) else false end);
create policy organization_media_member_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'organization-media' and case when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then asystent_private.is_org_member(((storage.foldername(name))[1])::uuid) else false end);
create policy organization_media_member_update on storage.objects for update to authenticated
  using (bucket_id = 'organization-media' and case when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then asystent_private.is_org_member(((storage.foldername(name))[1])::uuid) else false end)
  with check (bucket_id = 'organization-media' and case when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then asystent_private.is_org_member(((storage.foldername(name))[1])::uuid) else false end);
create policy organization_media_member_delete on storage.objects for delete to authenticated
  using (bucket_id = 'organization-media' and case when (storage.foldername(name))[1] ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then asystent_private.is_org_member(((storage.foldername(name))[1])::uuid) else false end);

notify pgrst, 'reload schema';
