-- Przypomnienie do firmy z Leadów, która nie odpisała: zapisujemy, kiedy właściciel je wysłał,
-- żeby ekran Start nie przypominał o tej samej firmie drugi raz. Nowa, opcjonalna kolumna —
-- istniejące dane się nie zmieniają. Zapis obejmują istniejące uprawnienia do tabeli i polityka
-- RLS „leads_admin_write” (tylko właściciel i administrator organizacji z dostępem do Leadów).

alter table public.leads add column if not exists followed_up_at timestamptz;

comment on column public.leads.followed_up_at is
  'Kiedy wysłano jedno przypomnienie do firmy, która nie odpisała. Po nim ekran Start już nie przypomina.';

notify pgrst, 'reload schema';
