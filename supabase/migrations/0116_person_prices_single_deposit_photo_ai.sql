/*
 Trzy poprawki po próbach w prawdziwym pensjonacie.

 1. Cennik: cena za osobę, za dobę i za osobę za dobę, z osobną ceną np. dla dzieci. `times_param` mówi, przez którą
    odpowiedź klienta pomnożyć jeszcze raz (liczba dób), a `rates` to ceny pozostałych grup: [{"param":"dzieci","amountGr":5000}].
 2. Zadatek, przy którym firma odwołując oddaje tę samą kwotę, a nie podwójną: nowy rodzaj `zadatek_1x`.
    Rodzaj zapisuje się przy rezerwacji jak dotąd, więc wcześniejsze rezerwacje zostają na zasadach, na jakich powstały.
 3. Opisywanie zdjęć w galerii przez AI ma w rejestrze zużycia własną nazwę `photo_description`.

 Dochodzą dwie kolumny. Cztery ograniczenia przyjmują więcej wartości niż dotąd, więc żaden istniejący wiersz ich nie łamie.
 Niczego nie usuwamy, RLS i uprawnienia bez zmian: nowe kolumny obejmują te same zasady co resztę tabeli.
*/
do $preflight$
begin
  if to_regclass('public.quote_services') is null or not exists (select 1 from information_schema.columns
    where table_schema='public' and table_name='visits' and column_name='deposit_kind') then
    raise exception '0116 requires 0074_quotes and 0093_deposits_and_offer_photos';
  end if;
end
$preflight$;

alter table public.quote_services
  add column times_param text check (times_param is null or times_param ~ '^[a-z][a-z0-9_]{0,39}$'),
  add column rates jsonb not null default '[]'::jsonb check (jsonb_typeof(rates)='array' and jsonb_array_length(rates) <= 5),
  drop constraint quote_services_unit_check,
  add constraint quote_services_unit_check check (unit in ('szt','m2','mb','godz','km','kg','dzien','projekt','usluga','osoba','doba','osobodoba'));

alter table public.booking_settings
  drop constraint booking_settings_deposit_kind_check,
  add constraint booking_settings_deposit_kind_check check (deposit_kind in ('zaliczka','zadatek','zadatek_1x'));

alter table public.visits
  drop constraint visits_deposit_kind_check,
  add constraint visits_deposit_kind_check check (deposit_kind in ('zaliczka','zadatek','zadatek_1x'));

alter table public.ai_usage
  drop constraint ai_usage_feature_check,
  add constraint ai_usage_feature_check check (feature in ('content_generation','social_post_revision','autoreklama_generation','autoreklama_revision',
    'gmail_reply_suggestion','scheduled_social_suggestion','inbox_classification','photo_description','unclassified'));
