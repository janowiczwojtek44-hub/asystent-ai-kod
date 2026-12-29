/*
 Raport w poniedziałek rano: jeden e-mail do właściciela o tym, co wydarzyło się w zeszłym tygodniu.
 Ilu klientów dostało odpowiedź, ile rezerwacji wpadło po godzinach, ile przyniósł Instagram i ile udało się odzyskać po odwołanych wizytach.

 - business_profiles.weekly_report: czy firma chce raport. Nowe firmy mają go włączonego, dotychczasowe zostają bez zmian (wyłączony),
 - business_profiles.weekly_report_on: poniedziałek, w który raport został już przejęty do wysłania,
 - claim_weekly_reports: wybiera firmy, oznacza je i od razu liczy tydzień. Tylko dla serwera aplikacji.

 Nic nie usuwamy. RLS profilu firmy bez zmian: czyta go członek firmy, a przełącznik zmienia właściciel lub administrator.
*/
alter table public.business_profiles
  add column weekly_report boolean not null default false,
  add column weekly_report_on date;
alter table public.business_profiles alter column weekly_report set default true;
grant select(weekly_report), update(weekly_report) on public.business_profiles to authenticated;

create function public.claim_weekly_reports(batch_size integer default 3)
returns setof jsonb language plpgsql security definer set search_path=pg_catalog,public
as $function$
declare
  local_now timestamp := now() at time zone 'Europe/Warsaw';
  first_day date := local_now::date-7;
  from_at timestamptz := first_day::timestamp at time zone 'Europe/Warsaw';
  to_at timestamptz := local_now::date::timestamp at time zone 'Europe/Warsaw';
begin
  if coalesce(auth.role(),'')<>'service_role' then raise exception 'service_role_required' using errcode='42501'; end if;
  -- Poniedziałek od 7 do 10. Później raport byłby już nie na rano, więc czeka do następnego tygodnia.
  if extract(isodow from local_now)<>1 or extract(hour from local_now) not between 7 and 9 then return; end if;

  return query with picked as (
    select p.organization_id from public.business_profiles p
    where p.weekly_report and p.weekly_report_on is distinct from local_now::date
      and asystent_private.company_mailbox(p.organization_id,null) is not null and asystent_private.organization_access_is_enabled(p.organization_id)
    order by p.organization_id limit greatest(1,least(coalesce(batch_size,3),20)) for update of p skip locked
  ), marked as (
    update public.business_profiles p set weekly_report_on=local_now::date from picked where p.organization_id=picked.organization_id returning p.organization_id, p.business_name, p.business_email
  )
  select jsonb_build_object('organization_id',m.organization_id,'from',first_day,'business',m.business_name,'trade',s.trade,
    'actor',o.user_id,'channel',asystent_private.company_mailbox(m.organization_id,s.mail_channel),
    'to',coalesce(nullif(s.notify_email,''),nullif(m.business_email,''),(select u.email from auth.users u where u.id=o.user_id)),
    'replies',(select jsonb_build_object('people',count(distinct lower(coalesce(nullif(c.sender,''),c.source_thread_id,c.id::text))),'written',count(*) filter (where c.ai_draft is not null),'automated',count(*) filter (where h.details @> '{"automated":true}'::jsonb))
      from public.inbox_case_history h join public.inbox_cases c on c.organization_id=h.organization_id and c.id=h.case_id
      where h.organization_id=m.organization_id and h.event_type='reply_sent' and h.created_at>=from_at and h.created_at<to_at),
    -- Bez wpisanych godzin otwarcia nie wiemy, co jest „po godzinach”.
    'has_hours',exists(select 1 from public.business_hours b where b.organization_id=m.organization_id and b.is_open),
    'visits',public.visits_summary(m.organization_id,from_at,to_at),
    'channels',(select coalesce(jsonb_agg(to_jsonb(ch)),'[]'::jsonb) from public.visits_by_channel(m.organization_id,from_at,to_at) ch),
    'recovered',(select jsonb_build_object('count',count(*),'gr',coalesce(sum(x.recovered_gr),0)) from public.visit_openings x where x.organization_id=m.organization_id and x.status='taken' and x.taken_at>=from_at and x.taken_at<to_at))
  from marked m left join public.booking_settings s on s.organization_id=m.organization_id
    left join lateral (select om.user_id from public.organization_members om where om.organization_id=m.organization_id and om.role in ('owner','admin') order by (om.role='owner') desc, om.created_at limit 1) o on true;
end;
$function$;
revoke all on function public.claim_weekly_reports(integer) from public, anon, authenticated;
grant execute on function public.claim_weekly_reports(integer) to service_role;
