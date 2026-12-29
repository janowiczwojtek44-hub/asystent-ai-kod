-- Facebook i Instagram w czterech krokach (jak Gmail): firma zakłada darmowe konto
-- deweloperskie Meta i wysyła link do swojego profilu, administrator systemu dodaje
-- ją jako testera aplikacji Meta i oznacza zgłoszenie jako „zaproszone”. Wtedy
-- w Integracjach włącza się krok „Zaakceptuj zaproszenie” i przycisk „Połącz Facebook”.
--
-- Jeden wiersz na firmę. Zapisy robi wyłącznie serwer (service_role) po sprawdzeniu
-- roli właściciela/administratora firmy albo administratora systemu. Członkowie firmy
-- mogą tylko odczytać stan zgłoszenia swojej firmy.

create table public.meta_access_requests (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  profile_url text not null check (char_length(profile_url) between 25 and 300 and profile_url like 'https://www.facebook.com/%'),
  status text not null default 'pending' check (status in ('pending', 'invited')),
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  invited_at timestamptz,
  invited_by uuid references auth.users(id) on delete set null,
  check ((status = 'invited') = (invited_at is not null))
);

create index meta_access_requests_pending_idx on public.meta_access_requests (requested_at) where status = 'pending';

alter table public.meta_access_requests enable row level security;
alter table public.meta_access_requests force row level security;
revoke all on public.meta_access_requests from public, anon, authenticated;
grant select on public.meta_access_requests to authenticated;
grant select, insert, update, delete on public.meta_access_requests to service_role;

create policy meta_access_requests_member_read on public.meta_access_requests for select to authenticated
  using (asystent_private.is_org_member(organization_id));

comment on table public.meta_access_requests is
  'Zgłoszenia profilu Facebook do dodania jako tester aplikacji Meta. Zapis tylko przez serwer.';

notify pgrst, 'reload schema';
