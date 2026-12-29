/*
 Sprawiedliwa wysyłka i posty, które utknęły.

 1. Zaplanowane wiadomości wychodziły według samej godziny, ze wszystkich firm naraz. Firma, która zaplanowała sto maili na 9:00, opóźniała
    przypomnienia wszystkich pozostałych o kilkadziesiąt minut. Teraz najpierw wychodzi pierwsza czekająca wiadomość każdej firmy, potem druga itd.
    Tak samo zaplanowane posty.
 2. Post, którego publikacja się nie udała, miał w aplikacji przyciski „Zatwierdź ponownie” i „Przenieś do szkiców”, ale baza zawsze je odrzucała.
    Teraz właściciel albo administrator może go odblokować. To jest zarazem potwierdzenie, że posta nie ma na stronie (tak prosi ekran),
    więc niepewna wcześniejsza próba przestaje blokować następną. Ślad po niej zostaje, z dopiskiem „checked:”.
 3. Post publikowany ręcznie, przy którym serwer przerwał pracę w połowie, zostawał na zawsze w stanie „publikuje się”. Po 15 minutach
    dostaje stan „nie udało się” z niepewnym wynikiem, tak jak post zaplanowany.

 Niczego nie usuwamy, tabele i RLS bez zmian. Trzy funkcje zmieniają tylko treść: te same argumenty, wyniki i uprawnienia.
*/
do $preflight$
begin
  if to_regclass('asystent_private.inbox_ai_turns') is null then raise exception '0115 requires 0114_fair_queue_and_client_links'; end if;
end
$preflight$;

create or replace function public.claim_due_scheduled_messages(batch_size integer default 3)
returns setof public.scheduled_messages
language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server role required' using errcode = '42501'; end if;
  update public.scheduled_messages set status = 'failed', error_code = 'send_outcome_unknown', updated_at = now()
    where status = 'sending' and updated_at < now() - interval '15 minutes';
  return query
    with ranked as (
      select w.id, row_number() over (partition by w.organization_id order by w.send_at, w.id) as place
      from public.scheduled_messages w where w.status = 'scheduled' and w.send_at <= now()
    ), picked as materialized (
      select m.id from public.scheduled_messages m join ranked r on r.id = m.id
      where m.status = 'scheduled'
      order by r.place, m.send_at, m.id
      limit greatest(1, least(coalesce(batch_size, 3), 10))
      for update of m skip locked
    )
    update public.scheduled_messages s set status = 'sending', attempts = s.attempts + 1, updated_at = now()
    from picked where s.id = picked.id
    returning s.*;
end
$$;

create or replace function public.claim_due_social_jobs(batch_size integer default 10, lease_seconds integer default 120)
returns table (job_id uuid, organization_id uuid, post_id uuid, platform text, post_body text, idempotency_key uuid, lease_token uuid, attempt_number smallint)
language plpgsql security definer set search_path = pg_catalog, public, pg_temp
as $$
begin
  if batch_size not between 1 and 50 or lease_seconds not between 30 and 900 then
    raise exception 'Invalid scheduler batch or lease size' using errcode='22023';
  end if;

  with expired as (
    update public.social_schedule_jobs j set status='uncertain',lease_token=null,lease_expires_at=null,
      error_code='lease_expired_outcome_unknown',completed_at=now()
    where j.status='leased' and j.lease_expires_at<=now()
    returning j.organization_id,j.post_id,j.idempotency_key
  ),posts as (
    update public.social_posts p set status='failed',last_error='lease_expired_outcome_unknown',updated_at=now()
    from expired e where p.organization_id=e.organization_id and p.id=e.post_id returning p.organization_id,p.id
  )
  update public.social_publications publication set status='failed',error_code='lease_expired_outcome_unknown',completed_at=now()
  from expired e where publication.organization_id=e.organization_id and publication.idempotency_key=e.idempotency_key;

  -- Publikacja ręczna nie ma zadania w kolejce, więc przerwanej nikt by nie zamknął.
  with stuck as (
    update public.social_publications publication set status='failed',error_code='unknown:interrupted',completed_at=now()
    where publication.status='publishing' and publication.created_at < now()-interval '15 minutes'
      and not exists (select 1 from public.social_schedule_jobs j where j.organization_id=publication.organization_id and j.idempotency_key=publication.idempotency_key)
    returning publication.organization_id,publication.post_id
  )
  update public.social_posts p set status='failed',last_error='unknown:interrupted',updated_at=now()
  from stuck s where p.organization_id=s.organization_id and p.id=s.post_id and p.status='publishing';

  return query
  with due as (
    select j.id,row_number() over (partition by j.organization_id order by j.scheduled_at,j.created_at) as place
    from public.social_schedule_jobs j
    join public.social_posts p on p.organization_id=j.organization_id and p.id=j.post_id
    join public.organization_social_settings s on s.organization_id=j.organization_id
    where j.status='queued' and j.scheduled_at<=now() and j.next_attempt_at<=now() and p.status='scheduled'
      and public.system_admin_resolve_feature_access(j.organization_id,p.created_by,'social_publish')
      and ((s.publication_mode='automatic' and s.automation_enabled) or s.publication_mode='approval')
  ),candidates as materialized (
    select j.id from public.social_schedule_jobs j join due d on d.id=j.id
    where j.status='queued'
    order by d.place,j.scheduled_at,j.created_at for update of j skip locked limit batch_size
  ),leased as (
    update public.social_schedule_jobs j set status='leased',attempts=j.attempts+1,
      lease_token=gen_random_uuid(),lease_expires_at=now()+make_interval(secs=>lease_seconds)
    from candidates c where j.id=c.id
    returning j.id,j.organization_id,j.post_id,j.platform,j.idempotency_key,j.lease_token,j.attempts
  ),posts as (
    update public.social_posts p set status='publishing',last_error=null,updated_at=now()
    from leased l where p.organization_id=l.organization_id and p.id=l.post_id returning l.id as job_id,p.body
  ),publications as (
    update public.social_publications publication set status='publishing',error_code=null,completed_at=null
    from leased l where publication.organization_id=l.organization_id and publication.idempotency_key=l.idempotency_key
    returning publication.id
  )
  select l.id,l.organization_id,l.post_id,l.platform,p.body,l.idempotency_key,l.lease_token,l.attempts
  from leased l join posts p on p.job_id=l.id;
end
$$;

create or replace function public.set_social_post_status(target_organization_id uuid, target_post_id uuid, next_status text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare actor_role text; previous text;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select m.role into actor_role from public.organization_members m
    where m.organization_id = target_organization_id and m.user_id = auth.uid();
  if actor_role is null then raise exception 'Organization membership required' using errcode = '42501'; end if;
  if next_status not in ('approved','rejected','draft') then raise exception 'Invalid status' using errcode = '22023'; end if;
  select p.status into previous from public.social_posts p
    where p.organization_id = target_organization_id and p.id = target_post_id for update;
  if (next_status in ('approved','rejected') or previous = 'failed') and actor_role not in ('owner','admin') then
    raise exception 'Owner or administrator required' using errcode = '42501';
  end if;
  if previous is null or previous not in ('draft','pending_approval','approved','rejected','failed') then raise exception 'Post not found' using errcode = 'P0002'; end if;
  if previous = 'failed' then
    -- Właściciel sprawdził swoją stronę: posta na niej nie ma, więc niepewna próba nie może dłużej blokować następnej.
    update public.social_publications p set error_code = 'checked:' || p.error_code
      where p.organization_id = target_organization_id and p.post_id = target_post_id and p.status = 'failed' and p.error_code like 'unknown:%';
    update public.social_schedule_jobs j set status = 'failed'
      where j.organization_id = target_organization_id and j.post_id = target_post_id and j.status = 'uncertain';
    update public.social_posts p set status = next_status, scheduled_at = null, last_error = null, updated_at = now()
      where p.organization_id = target_organization_id and p.id = target_post_id;
  else
    update public.social_posts p set status = next_status, updated_at = now()
      where p.organization_id = target_organization_id and p.id = target_post_id;
  end if;
end;
$$;

revoke all on function public.claim_due_scheduled_messages(integer) from public, anon, authenticated;
grant execute on function public.claim_due_scheduled_messages(integer) to service_role;
revoke all on function public.claim_due_social_jobs(integer,integer) from public, anon, authenticated;
grant execute on function public.claim_due_social_jobs(integer,integer) to service_role;
revoke all on function public.set_social_post_status(uuid,uuid,text) from public, anon;
grant execute on function public.set_social_post_status(uuid,uuid,text) to authenticated;
