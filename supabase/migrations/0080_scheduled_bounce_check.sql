-- Wykrywanie zwrotek (maili „nie doręczono”) dla zaplanowanych wiadomości wysłanych z Gmaila.
-- Gmail wkłada zwrotkę do tego samego wątku co wysłaną wiadomość, więc zapisujemy id wątku.
-- Zmiana tylko dodaje kolumnę i indeks; RLS i polityki tabeli zostają bez zmian.

alter table public.scheduled_messages
  add column if not exists provider_thread_id text check (provider_thread_id is null or char_length(provider_thread_id) <= 200);

-- Scheduler co minutę szuka świeżo wysłanych wiadomości Gmaila (ostatnie 2 godziny).
create index if not exists scheduled_messages_recent_gmail_sent_idx
  on public.scheduled_messages (sent_at)
  where status = 'sent' and channel = 'gmail' and provider_message_id is not null;

notify pgrst, 'reload schema';
