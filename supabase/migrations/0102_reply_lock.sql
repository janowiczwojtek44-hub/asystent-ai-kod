/*
 Jedna wiadomość, jedna odpowiedź.

 send_lock_at mówi, że ktoś (człowiek albo automat) właśnie odpisuje na tę wiadomość. Aplikacja ustawia ją jednym zapisem,
 tylko gdy jest pusta albo starsza niż 10 minut. Z dwóch wywołań naraz wiersz dostaje jedno, więc klient nie dostanie dwóch odpowiedzi.
 Po wysyłce kolumna jest czyszczona. 10 minut to zapas na wypadek przerwanego procesu.

 Sama nowa kolumna, bez zmiany danych i uprawnień. Dotychczasowa aplikacja działa z tą bazą bez zmian.
*/
alter table public.inbox_cases add column send_lock_at timestamptz;
