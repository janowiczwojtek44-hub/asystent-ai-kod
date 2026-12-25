-- Po „Rozłącz” wiersz w organization_integrations znika, więc aplikacja nie wiedziała, że firma
-- przeszła już kroki łączenia (zaproszenie do aplikacji Meta, lista kont Google), i kazała robić je od nowa.
-- Ta tabela pamięta jedno: że dana usługa była kiedyś połączona i kiedy ostatnio.
-- Bez tokenów, haseł, adresów i nazw kont. „Rozłącz” nadal usuwa cały dostęp do konta.
--
-- Zapisuje wyzwalacz przy każdym udanym połączeniu, niezależnie od ścieżki (Google, Facebook, hasło aplikacji).
-- Członkowie firmy mogą tylko odczytać wiersze swojej firmy.

create table public.organization_connection_history (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  provider text not null check (char_length(provider) between 2 and 40),
  last_connected_at timestamptz not null default now(),
  primary key (organization_id, provider)
);

alter table public.organization_connection_history enable row level security;
alter table public.organization_connection_history force row level security;
revoke all on public.organization_connection_history from public, anon, authenticated;
grant select on public.organization_connection_history to authenticated;
grant select on public.organization_connection_history to service_role;

create policy organization_connection_history_member_read on public.organization_connection_history for select to authenticated
  using (asystent_private.is_org_member(organization_id));

comment on table public.organization_connection_history is
  'Które usługi firma już kiedyś połączyła. Dzięki temu po rozłączeniu łączy się jednym kliknięciem. Zapis tylko przez wyzwalacz.';

create function asystent_private.remember_connection()
returns trigger language plpgsql security definer set search_path = pg_catalog, public
as $function$
begin
  insert into public.organization_connection_history(organization_id, provider, last_connected_at)
  values (new.organization_id, new.provider, coalesce(new.connected_at, now()))
  on conflict (organization_id, provider) do update set last_connected_at = excluded.last_connected_at;
  return null;
end
$function$;
revoke all on function asystent_private.remember_connection() from public, anon, authenticated;

create trigger remember_connection after insert or update of connection_status, connected_at
  on public.organization_integrations for each row
  when (new.connection_status = 'connected')
  execute function asystent_private.remember_connection();

-- Połączenia, które już istnieją. Wygasłe też kiedyś działały.
insert into public.organization_connection_history(organization_id, provider, last_connected_at)
select organization_id, provider, connected_at from public.organization_integrations
on conflict (organization_id, provider) do nothing;

notify pgrst, 'reload schema';
