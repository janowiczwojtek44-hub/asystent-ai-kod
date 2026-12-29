-- Czy zaliczka naprawdę zmniejsza nieobecności: wspólny wynik firm z jednej branży.
-- Firma dołącza sama w ustawieniach (domyślnie nie) i w każdej chwili może się wycofać. Wynik jest wyłącznie zbiorczy:
-- powstaje dopiero od 5 firm w każdej z porównywanych grup, bez nazw firm, danych klientów i liczb pojedynczej firmy.
-- Niczego nie zapisujemy na boku: po wycofaniu się firma znika z następnego obliczenia.
-- Tylko nowe kolumny i funkcje. Dotychczasowe dane i uprawnienia bez zmian.

alter table public.booking_settings
  add column share_stats boolean not null default false,
  add column share_stats_changed_at timestamptz,
  -- Bez klucza obcego: usunięcie konta nie może kasować śladu, kto podjął decyzję.
  add column share_stats_changed_by uuid;
comment on column public.booking_settings.share_stats is 'Zgoda firmy na udział w zbiorczej statystyce branży (umowa powierzenia, §4).';
comment on column public.booking_settings.share_stats_changed_at is 'Kiedy ostatnio włączono albo wyłączono wspólną statystykę. Wpisuje baza.';

-- Datę i osobę wpisuje baza. Wartości przysłane z zewnątrz nie mają znaczenia.
create function asystent_private.stamp_share_stats() returns trigger language plpgsql set search_path=pg_catalog,public
as $function$
begin
  if tg_op='INSERT' then
    new.share_stats_changed_at := case when new.share_stats then now() end;
    new.share_stats_changed_by := case when new.share_stats then auth.uid() end;
  elsif new.share_stats is distinct from old.share_stats then
    new.share_stats_changed_at := now(); new.share_stats_changed_by := auth.uid();
  else
    new.share_stats_changed_at := old.share_stats_changed_at; new.share_stats_changed_by := old.share_stats_changed_by;
  end if;
  return new;
end $function$;
revoke all on function asystent_private.stamp_share_stats() from public, anon, authenticated;
create trigger booking_settings_share_stats before insert or update on public.booking_settings for each row execute function asystent_private.stamp_share_stats();

-- Jedyne miejsce, które czyta wizyty wielu firm naraz. Samo pilnuje zgody i minimum 5 firm, więc żaden kod nie może tego obejść.
--  * każda firma waży tyle samo, żeby jedna duża nie była całym wynikiem;
--  * firma, która ani razu nie zaznaczyła nieobecności, odpada: nie wiadomo, czy wszyscy przyszli, czy nikt tego nie notuje;
--  * poniżej 20 terminów w grupie to przypadek, a nie wynik;
--  * „lower” i „higher” tylko wtedy, gdy różnica jest za duża na przypadek (test t na wynikach firm; 2,8 wystarcza już przy 5 firmach).
create function asystent_private.deposit_effect(target_trade text default null)
returns table(trade text, firms_with integer, percent_with integer, firms_without integer, percent_without integer, verdict text)
language sql stable security definer set search_path=pg_catalog,public
as $function$
  with counted as (
    select s.trade, v.organization_id, v.deposit_asked_at is not null as asked, count(*) as met, count(*) filter (where v.status='no_show') as missed
    from public.booking_settings s join public.visits v on v.organization_id=s.organization_id
    where s.share_stats and s.trade not in ('','inna') and (target_trade is null or s.trade=target_trade)
      and asystent_private.organization_access_is_enabled(s.organization_id)
      and v.kind<>'block' and v.starts_at>=now()-interval '12 months'
      and (v.status in ('done','no_show') or (v.status in ('booked','confirmed') and v.ends_at<=now()))
    group by s.trade, v.organization_id, v.deposit_asked_at is not null
  ), firm as (
    select c.trade, c.asked, c.met, c.missed::numeric/c.met as rate, sum(c.missed) over (partition by c.organization_id) as marked from counted c
  ), side as (
    select f.trade, f.asked, count(*)::integer as firms, avg(f.rate) as mean, coalesce(stddev_samp(f.rate),0) as spread
    from firm f where f.marked>0 and f.met>=20 group by f.trade, f.asked having count(*)>=5
  )
  select w.trade, w.firms, round(100*w.mean)::integer, n.firms, round(100*n.mean)::integer,
    case when round(100*w.mean)=round(100*n.mean) or abs(w.mean-n.mean)<=2.8*sqrt(w.spread*w.spread/w.firms+n.spread*n.spread/n.firms) then 'unclear'
      when w.mean<n.mean then 'lower' else 'higher' end
  from side w join side n on n.trade=w.trade and w.asked and not n.asked
  order by w.trade;
$function$;
revoke all on function asystent_private.deposit_effect(text) from public, anon, authenticated, service_role;

-- Dla firmy: wynik jej branży, gdy sama bierze udział. W pozostałych przypadkach nic.
create function public.deposit_effect(target_organization_id uuid)
returns table(firms_with integer, percent_with integer, firms_without integer, percent_without integer, verdict text)
language sql stable security definer set search_path=pg_catalog,public
as $function$
  select e.firms_with, e.percent_with, e.firms_without, e.percent_without, e.verdict
  from public.booking_settings s cross join lateral asystent_private.deposit_effect(s.trade) e
  where s.organization_id=target_organization_id and s.share_stats and (select asystent_private.can_manage_visits(target_organization_id));
$function$;
revoke all on function public.deposit_effect(uuid) from public, anon, authenticated;
grant execute on function public.deposit_effect(uuid) to authenticated;

-- Dla administratora systemu: ile firm bierze udział w każdej branży i wynik, gdy już wolno go policzyć.
create function public.get_system_admin_deposit_effect(actor_user_id uuid)
returns table(trade text, agreed integer, firms_with integer, percent_with integer, firms_without integer, percent_without integer, verdict text)
language plpgsql stable security definer set search_path=pg_catalog,public
as $function$
begin
  if auth.role() is distinct from 'service_role' or not exists(select 1 from public.system_admins a where a.user_id=actor_user_id) then raise exception 'System administrator required' using errcode='42501'; end if;
  return query select g.trade, g.agreed, e.firms_with, e.percent_with, e.firms_without, e.percent_without, e.verdict
    from (select s.trade, count(*)::integer as agreed from public.booking_settings s where s.share_stats and s.trade<>'' group by s.trade) g
      left join asystent_private.deposit_effect() e on e.trade=g.trade
    order by g.agreed desc, g.trade;
end
$function$;
revoke all on function public.get_system_admin_deposit_effect(uuid) from public, anon, authenticated;
grant execute on function public.get_system_admin_deposit_effect(uuid) to service_role;
