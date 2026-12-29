-- Durable per-organization deduplication for paid AI requests. A repeated key
-- never starts another provider request; ambiguous outcomes remain blocked.
do $preflight$
begin
  if to_regclass('public.ai_usage') is null
    or to_regclass('public.organization_members') is null
    or to_regclass('public.organizations') is null then
    raise exception '0052 requires the BYOK and organization migrations';
  end if;
end
$preflight$;

create table public.ai_request_idempotency (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  user_id uuid not null references auth.users(id) on delete restrict,
  endpoint text not null check (endpoint in ('content_generation')),
  idempotency_key uuid not null,
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'reserved'
    check (status in ('reserved','provider_started','succeeded','failed','unknown')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id,endpoint,idempotency_key)
);
create index ai_request_idempotency_user_idx
  on public.ai_request_idempotency(organization_id,user_id,created_at desc);
alter table public.ai_request_idempotency enable row level security;
alter table public.ai_request_idempotency force row level security;
revoke all on public.ai_request_idempotency from public,anon,authenticated,service_role;
grant select,insert,update on public.ai_request_idempotency to service_role;

create policy ai_request_idempotency_admin_read on public.ai_request_idempotency
  for select to authenticated
  using (exists(select 1 from public.organization_members m
    where m.organization_id=ai_request_idempotency.organization_id
      and m.user_id=(select auth.uid()) and m.role in ('owner','admin')));

create function public.begin_ai_request(
  actor_user_id uuid,target_organization_id uuid,target_endpoint text,
  request_idempotency_key uuid,target_request_hash text
) returns text
language plpgsql security definer set search_path=pg_catalog,public,auth
as $function$
declare
  existing public.ai_request_idempotency%rowtype;
  actor_role text;
  inserted boolean := false;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or target_endpoint not in ('content_generation') or request_idempotency_key is null
    or target_request_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'Invalid authenticated AI request' using errcode='42501';
  end if;
  select m.role into actor_role from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=actor_user_id;
  if actor_role not in ('owner','admin') then
    raise exception 'Owner or administrator required' using errcode='42501';
  end if;
  insert into public.ai_request_idempotency(organization_id,user_id,endpoint,idempotency_key,request_hash)
    values(target_organization_id,actor_user_id,target_endpoint,request_idempotency_key,target_request_hash)
    on conflict (organization_id,endpoint,idempotency_key) do nothing
    returning true into inserted;
  select * into existing from public.ai_request_idempotency r
    where r.organization_id=target_organization_id and r.endpoint=target_endpoint
      and r.idempotency_key=request_idempotency_key;
  if existing.user_id is distinct from actor_user_id or existing.request_hash is distinct from target_request_hash then
    raise exception 'Idempotency key reused with different request data' using errcode='23505';
  end if;
  if existing.created_at < now()-interval '24 hours' then
    raise exception 'Idempotency record is older than the recovery window' using errcode='55000';
  end if;
  return case when coalesce(inserted,false) then 'new' else existing.status end;
end
$function$;
revoke all on function public.begin_ai_request(uuid,uuid,text,uuid,text) from public,anon,service_role;
grant execute on function public.begin_ai_request(uuid,uuid,text,uuid,text) to authenticated;

create function public.finish_ai_request(
  target_organization_id uuid,target_endpoint text,target_idempotency_key uuid,
  target_status text
) returns boolean
language plpgsql security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role'
    or target_status not in ('provider_started','succeeded','failed','unknown') then
    raise exception 'Server role and valid AI request status required' using errcode='42501';
  end if;
  update public.ai_request_idempotency r set status=target_status,updated_at=now()
    where r.organization_id=target_organization_id and r.endpoint=target_endpoint
      and r.idempotency_key=target_idempotency_key
      and (r.status='reserved'
        or r.status='provider_started' and target_status in ('succeeded','failed','unknown'));
  return found;
end
$function$;
revoke all on function public.finish_ai_request(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.finish_ai_request(uuid,text,uuid,text) to service_role;

comment on table public.ai_request_idempotency is
  'Durable BYOK request ledger. Existing keys are never replayed automatically; unknown results require reconciliation.';
notify pgrst,'reload schema';
