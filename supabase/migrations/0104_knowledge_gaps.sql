/*
 Pytania klientów, na które asystent nie znał odpowiedzi.

 Dotąd brakująca informacja trafiała tylko do important_reason w jednej wiadomości i znikała po odpisaniu.
 Teraz każda zostaje osobnym wierszem: po miesiącu widać, o co ludzie pytają, zanim kupią, a odpowiedzi zasilają bazę wiedzy i posty.

 - question: krótka nazwa brakującej informacji (np. „cena strzyżenia męskiego”). details: cały opis, gdy nie mieści się w nazwie.
   Serwer zapisuje oba bez danych klienta.
 - Zapisuje wyłącznie serwer. Osoby z firmy czytają, właściciel i administrator mogą tylko zmienić stan.
 - Usunięcie wiadomości nie kasuje pytania, tylko odłącza je od rozmowy.
*/
create table public.knowledge_gaps (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  case_id uuid,
  channel text not null default '' check (char_length(channel) <= 40),
  question text not null check (char_length(btrim(question)) between 3 and 200),
  details text not null default '' check (char_length(details) <= 800),
  status text not null default 'open' check (status in ('open','answered','dismissed')),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check ((status = 'open') = (closed_at is null)),
  unique (organization_id, case_id, question),
  foreign key (organization_id, case_id) references public.inbox_cases(organization_id, id) on delete set null (case_id)
);
create index knowledge_gaps_recent_idx on public.knowledge_gaps (organization_id, created_at desc);
create index knowledge_gaps_open_idx on public.knowledge_gaps (organization_id, created_at desc) where status = 'open';

alter table public.knowledge_gaps enable row level security;
alter table public.knowledge_gaps force row level security;
revoke all on public.knowledge_gaps from public, anon, authenticated, service_role;
grant select on public.knowledge_gaps to authenticated;
grant update (status, closed_at) on public.knowledge_gaps to authenticated;
grant select, insert, update on public.knowledge_gaps to service_role;

create policy knowledge_gaps_member_read on public.knowledge_gaps for select to authenticated
  using ((select asystent_private.is_org_member(organization_id)) and (select asystent_private.organization_access_is_enabled(organization_id)));
create policy knowledge_gaps_manager_update on public.knowledge_gaps for update to authenticated
  using ((select asystent_private.is_org_manager(organization_id)) and (select asystent_private.organization_access_is_enabled(organization_id)))
  with check ((select asystent_private.is_org_manager(organization_id)) and (select asystent_private.organization_access_is_enabled(organization_id)));

-- Pytania, które wciąż czekają w skrzynkach, ratujemy od razu. Pomijamy opisy z numerem albo adresem, bo tu mają być bez danych klienta.
insert into public.knowledge_gaps (organization_id, case_id, channel, question, details, created_at)
select organization_id, id, channel, btrim(left(important_reason, 200)), case when char_length(important_reason) > 200 then important_reason else '' end, coalesce(last_analyzed_at, created_at)
from public.inbox_cases
where last_error_code = 'ai_missing_knowledge' and char_length(btrim(important_reason)) >= 3
  and important_reason <> 'AI nie znalazło odpowiedzi w bazie wiedzy.' and important_reason !~ '@|\d{6,}|(\d[ -]?){9,}'
on conflict do nothing;
