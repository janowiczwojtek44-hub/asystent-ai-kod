/*
 Oryginał szkicu AI obok tego, co naprawdę wysłał człowiek.

 Dotąd wysłana odpowiedź nadpisywała reply_draft i nie było wiadomo, co właściciel poprawił. Teraz:
 - ai_draft: dokładnie to, co napisało AI (puste, gdy szkic pochodzi z cennika, z wcześniejszej wiadomości albo napisał go człowiek),
 - reply_edited: baza sama liczy, czy człowiek zmienił ten szkic przed wysłaniem. Z takich par asystent uczy się stylu firmy.

 Treść ma te same uprawnienia co reszta wiadomości (RLS tabeli inbox_cases bez zmian). Dotychczasowe dane zostają nietknięte.
*/
alter table public.inbox_cases
  add column ai_draft text constraint inbox_cases_ai_draft_check check (ai_draft is null or char_length(ai_draft) <= 10000),
  add column reply_edited boolean generated always as (reply_status = 'sent' and ai_draft is not null and reply_draft is not null and btrim(reply_draft) <> btrim(ai_draft)) stored;

create index inbox_cases_edited_replies_idx on public.inbox_cases (organization_id, updated_at desc) where reply_edited;
