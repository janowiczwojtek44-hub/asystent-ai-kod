-- Gmail w trzech krokach: firma zgłasza adres Gmail, administrator systemu dodaje go
-- w Google Cloud (lista testerów aplikacji OAuth) i zatwierdza zgłoszenie w panelu.
-- Dopiero wtedy w Integracjach włącza się przycisk „Połącz Gmail”.
--
-- Jeden wiersz na firmę. Zapisy robi wyłącznie serwer (service_role) po sprawdzeniu
-- roli właściciela/administratora firmy albo administratora systemu. Członkowie firmy
-- mogą tylko odczytać stan zgłoszenia swojej firmy.

create table public.gmail_access_requests (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  gmail_address text not null check (char_length(gmail_address) between 6 and 254 and gmail_address = lower(gmail_address)),
  status text not null default 'pending' check (status in ('pending', 'approved')),
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  check ((status = 'approved') = (approved_at is not null))
);

create index gmail_access_requests_pending_idx on public.gmail_access_requests (requested_at) where status = 'pending';

alter table public.gmail_access_requests enable row level security;
alter table public.gmail_access_requests force row level security;
revoke all on public.gmail_access_requests from public, anon, authenticated;
grant select on public.gmail_access_requests to authenticated;
grant select, insert, update, delete on public.gmail_access_requests to service_role;

create policy gmail_access_requests_member_read on public.gmail_access_requests for select to authenticated
  using (asystent_private.is_org_member(organization_id));

comment on table public.gmail_access_requests is
  'Zgłoszenia adresu Gmail do weryfikacji (lista testerów Google OAuth). Zapis tylko przez serwer.';
