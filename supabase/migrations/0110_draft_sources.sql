/*
 Skąd asystent to wie.

 ai_sources: przy szkicu AI zapisujemy nazwy źródeł, na których się oparł (np. „godziny z profilu firmy”), i kwoty, których nie ma w danych firmy.
 Kształt: {"used": ["…"], "unsure": ["80 zł"]}. Puste, gdy szkic nie korzystał z żadnego faktu albo napisał go człowiek.

 Kolumna ma te same uprawnienia co reszta wiadomości (RLS tabeli inbox_cases bez zmian). Dotychczasowe dane zostają nietknięte.
*/
alter table public.inbox_cases
  add column ai_sources jsonb constraint inbox_cases_ai_sources_check check (ai_sources is null or (jsonb_typeof(ai_sources) = 'object' and octet_length(ai_sources::text) <= 4000));

comment on column public.inbox_cases.ai_sources is 'Źródła szkicu AI: {"used": [nazwy], "unsure": [kwoty spoza danych firmy]}';
