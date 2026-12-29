/*
 Przegląd skrzynki: ilu osobom z ostatnich 30 dni nikt nie odpisał.

 Po połączeniu poczty serwer czyta same nagłówki (kto, kiedy, do kogo) z odebranych i z „Wysłanych” i zapisuje tylko wynik.
 Adresów i tematów tu nie ma. Treść pobiera wyłącznie dla wiadomości, które czekają, i trafia ona do Skrzynki jak każda inna.

 mailbox_reviews, jeden wiersz na skrzynkę:
 - people, answered, waiting: ile osób napisało, ile dostało odpowiedź i ile dalej czeka. listed: ile z czekających obejmuje ten przegląd.
 - pending_ids: numery wiadomości, których treści jeszcze nie pobraliśmy. since: od kiedy przegląd jest pełny, gdy skrzynka jest bardzo duża.
 - sent_known: czy udało się przeczytać „Wysłane”. drafts: właściciel poprosił o szkice, nawet gdy AI w tym kanale jest wyłączone.
 - Zapisuje wyłącznie serwer. Osoby z firmy tylko czytają.

 inbox_cases:
 - in_review: wiadomość znaleziona w przeglądzie. Automat nigdy nie odpisuje na nią sam.
 - needs_reply: czy klient czeka na odpowiedź, według AI. Puste, dopóki AI nie przeczytało.
 - answered_elsewhere_at: kiedy ktoś odpisał poza aplikacją, na przykład z telefonu.
*/
create table public.mailbox_reviews (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel text not null check (channel in ('imap_email','gmail','other_email')),
  status text not null default 'queued' check (status in ('queued','reading','done','failed')),
  days smallint not null default 30 check (days between 1 and 90),
  since timestamptz,
  sent_known boolean,
  people integer not null default 0 check (people >= 0),
  answered integer not null default 0 check (answered >= 0),
  waiting integer not null default 0 check (waiting >= 0),
  listed integer not null default 0 check (listed >= 0),
  pending_ids text[] not null default '{}' check (cardinality(pending_ids) <= 200),
  drafts boolean not null default false,
  attempts smallint not null default 0 check (attempts between 0 and 100),
  lease_until timestamptz,
  error_code text check (error_code is null or char_length(error_code) <= 80),
  requested_at timestamptz not null default now(),
  finished_at timestamptz,
  primary key (organization_id, channel),
  check ((status in ('done','failed')) = (finished_at is not null))
);
create index mailbox_reviews_unfinished_idx on public.mailbox_reviews (requested_at) where status in ('queued','reading');

alter table public.mailbox_reviews enable row level security;
alter table public.mailbox_reviews force row level security;
revoke all on public.mailbox_reviews from public, anon, authenticated, service_role;
grant select on public.mailbox_reviews to authenticated;
grant select, insert, update on public.mailbox_reviews to service_role;

create policy mailbox_reviews_member_read on public.mailbox_reviews for select to authenticated
  using ((select asystent_private.is_org_member(organization_id)) and (select asystent_private.organization_access_is_enabled(organization_id)));

alter table public.inbox_cases
  add column in_review boolean not null default false,
  add column needs_reply boolean,
  add column answered_elsewhere_at timestamptz;
create index inbox_cases_review_idx on public.inbox_cases (organization_id, received_at desc) where in_review;

-- Odpowiedzi wysłane poza aplikacją zamykają rozmowy. answers: [{"id": wiadomość, "at": kiedy ktoś odpisał}]. Zwraca numery zamkniętych.
create function public.close_answered_outside(target_organization_id uuid, answers jsonb) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare closed uuid[];
begin
  if (select auth.role()) is distinct from 'service_role' then raise exception 'service role required' using errcode = '42501'; end if;
  if jsonb_typeof(answers) is distinct from 'array' or jsonb_array_length(answers) > 500 then raise exception 'invalid answers' using errcode = '22023'; end if;
  with answered as (
    select distinct on ((item->>'id')::uuid) (item->>'id')::uuid as id, (item->>'at')::timestamptz as at from jsonb_array_elements(answers) item order by (item->>'id')::uuid, (item->>'at')::timestamptz desc
  ), waiting as (
    -- Zaplanowana odpowiedź to osobna decyzja właściciela, więc jej nie ruszamy.
    select item.id, item.status, answered.at from public.inbox_cases item join answered on answered.id = item.id
    where item.organization_id = target_organization_id and item.status <> 'resolved' and item.reply_status not in ('sent','approved') for update of item
  ), done as (
    update public.inbox_cases item set status = 'resolved', needs_ai_reply = false, ai_retry_at = null, answered_elsewhere_at = waiting.at, updated_at = now()
    from waiting where item.id = waiting.id returning item.id, waiting.status as before, waiting.at
  ), noted as (
    insert into public.inbox_case_history (organization_id, case_id, event_type, details)
    select target_organization_id, id, 'status_changed', jsonb_build_object('before', before, 'after', 'resolved', 'answered_outside', at) from done
  )
  select coalesce(array_agg(id), '{}') into closed from done;
  return closed;
end $$;
revoke all on function public.close_answered_outside(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.close_answered_outside(uuid, jsonb) to service_role;
