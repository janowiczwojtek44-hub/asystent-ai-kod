-- Prośba o opinię w Google: firma zapisuje w Profilu link do opinii ze swojej wizytówki Google,
-- a w Skrzynce jednym kliknięciem wstawia go do odpowiedzi. Nowa, opcjonalna kolumna —
-- istniejące dane się nie zmieniają. O tym, kto może ją zmienić, decyduje istniejąca polityka RLS
-- „Owners and admins can update business profile” (zapis kolumnami, jak dla pozostałych pól).

alter table public.business_profiles
  add column if not exists google_review_url text
  check (google_review_url is null or (char_length(google_review_url) between 12 and 500 and google_review_url like 'https://%'));

grant update (google_review_url) on public.business_profiles to authenticated;

comment on column public.business_profiles.google_review_url is
  'Link do wystawienia opinii w Google (np. https://g.page/r/…/review). Wstawiany do prośby o opinię w Skrzynce.';

notify pgrst, 'reload schema';
