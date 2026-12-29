-- Leady z internetu (Tavily + darmowe AI): opis, ocena, cytaty z opinii, źródło i oferta od AI.
-- Migracja tylko dodaje kolumny i poszerza listę źródeł; RLS, polityki i uprawnienia
-- (nadane na całą tabelę w 0082) zostają bez zmian.
-- lead_searches.provider pozwala policzyć globalną miesięczną pulę wyszukiwań w internecie.

alter table public.leads drop constraint leads_source_check;
alter table public.leads add constraint leads_source_check check (source in ('osm','manual','web'));

alter table public.leads
  add column description text not null default '' check (char_length(description) <= 400),
  add column rating numeric(2,1) check (rating between 0 and 5),
  add column reviews_count integer check (reviews_count >= 0),
  add column review_quotes jsonb not null default '[]'::jsonb
    check (jsonb_typeof(review_quotes) = 'array' and jsonb_array_length(review_quotes) <= 2),
  add column source_url text not null default '' check (char_length(source_url) <= 500),
  add column offer_body text not null default '' check (char_length(offer_body) <= 6000);

alter table public.lead_searches
  add column provider text not null default 'osm' check (provider in ('osm','web'));
create index lead_searches_provider_month_idx on public.lead_searches(provider, created_at);

update public.system_feature_flags
  set description = 'Leady: szukanie firm w internecie i na mapie, opis, opinie i oferta od AI'
  where feature_key = 'leads';
