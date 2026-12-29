-- Prostsze podłączanie AI („Połącz AI” przez OpenRouter) i oszczędzanie darmowego limitu.
-- Tylko nowe kolumny i indeksy; nic nie jest usuwane. Kolumna
-- organization_privacy_settings.ai_eu_only zostaje, ale aplikacja jej już nie używa.

-- Dzienny limit zapytań konta OpenRouter (50 na darmowym koncie, 1000 po doładowaniu).
alter table public.organization_ai_providers
  add column if not exists daily_request_limit integer
    check (daily_request_limit is null or daily_request_limit between 1 and 100000);

-- Kolejka AI skrzynki: ponawianie po limicie lub błędzie i osobny etap pisania odpowiedzi.
alter table public.inbox_cases
  add column if not exists ai_retry_at timestamptz,
  add column if not exists ai_attempts smallint not null default 0 check (ai_attempts between 0 and 100),
  add column if not exists needs_ai_reply boolean not null default false,
  -- Odcisk nadawcy i treści: ta sama wiadomość od tej samej osoby nie jest analizowana drugi raz.
  add column if not exists ai_fingerprint text check (ai_fingerprint is null or ai_fingerprint ~ '^[0-9a-f]{64}$');

-- Kolejka segregowania: wiadomości jeszcze nieprzeanalizowane.
create index if not exists inbox_cases_triage_queue_idx on public.inbox_cases (organization_id, created_at)
  where last_analyzed_at is null and reply_status = 'none';

-- Kolejka pisania: posegregowane wiadomości, które czekają na szkic odpowiedzi.
create index if not exists inbox_cases_reply_queue_idx on public.inbox_cases (organization_id, created_at)
  where needs_ai_reply and reply_status = 'none';

-- Szukanie wcześniej przeanalizowanej identycznej wiadomości.
create index if not exists inbox_cases_fingerprint_idx on public.inbox_cases (organization_id, ai_fingerprint)
  where ai_fingerprint is not null;

-- Licznik darmowego limitu: zapytania organizacji od północy UTC.
create index if not exists ai_usage_org_provider_created_idx on public.ai_usage (organization_id, provider, created_at desc);

notify pgrst, 'reload schema';
