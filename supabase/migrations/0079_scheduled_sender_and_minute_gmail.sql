-- 0079: dowód wysyłki zaplanowanych wiadomości i sprawdzanie Gmaila co minutę.
--
-- 1) scheduled_messages: z jakiego konta wiadomość wyszła (sender_account) i jej numer
--    u dostawcy (provider_message_id), żeby w Skrzynce pokazać „Wysłana z …” i link do Gmaila.
--    Kolumny są nowe i puste — istniejące wiersze się nie zmieniają. RLS i uprawnienia
--    tabeli zostają bez zmian (polityka scheduled_messages_tenant_admin obejmuje nowe kolumny).
-- 2) organization_automation_settings: interwał sprawdzania Gmaila może wynosić od 1 minuty
--    (wcześniej najmniej 30). To tylko poszerzenie zakresu — żadne istniejące ustawienie się nie zmienia.

alter table public.scheduled_messages
  add column if not exists sender_account text check (sender_account is null or char_length(sender_account) <= 320),
  add column if not exists provider_message_id text check (provider_message_id is null or char_length(provider_message_id) <= 200);

alter table public.organization_automation_settings
  drop constraint if exists organization_automation_settings_interval_minutes_check;
alter table public.organization_automation_settings
  add constraint organization_automation_settings_interval_minutes_check check (interval_minutes between 1 and 1440);

create or replace function public.save_automation_settings(
  actor_user_id uuid,target_organization_id uuid,target_automation_key text,target_enabled boolean,target_mode text,
  target_interval_minutes integer,target_timezone text,target_weekdays smallint[],
  target_active_start time,target_active_end time,target_quiet_enabled boolean,target_quiet_start time,target_quiet_end time,
  target_ai_provider_consent boolean,target_ai_cost_consent boolean,target_automation_consent boolean
) returns public.organization_automation_settings
language plpgsql security definer set search_path=pg_catalog,public,auth
as $function$
declare org_id uuid; result public.organization_automation_settings%rowtype;
begin
  if auth.role() is distinct from 'authenticated' or auth.uid() is distinct from actor_user_id
    or target_automation_key <> 'gmail_monitor'
    or target_mode not in ('off','monitor','prepare')
    or target_interval_minutes not between 1 and 1440
    or cardinality(target_weekdays) not between 1 and 7
    or not target_weekdays <@ array[1,2,3,4,5,6,7]::smallint[] then
    raise exception 'Invalid automation settings' using errcode='22023';
  end if;
  select m.organization_id into org_id from public.organization_members m
    where m.organization_id=target_organization_id and m.user_id=actor_user_id and m.role in ('owner','admin')
      and asystent_private.organization_access_is_enabled(m.organization_id)
    limit 1;
  if org_id is null then raise exception 'Organization administrator required' using errcode='42501'; end if;
  if target_enabled and (target_mode='off' or not target_automation_consent) then
    raise exception 'Automation consent and an active mode are required' using errcode='42501';
  end if;
  if target_enabled and target_mode='prepare' and not (target_ai_provider_consent and target_ai_cost_consent) then
    raise exception 'AI provider and cost consent are required' using errcode='42501';
  end if;
  if target_enabled and not exists(select 1 from public.organization_integrations i
    where i.organization_id=org_id and i.provider='google_gmail' and i.connection_status='connected') then
    raise exception 'A connected Gmail account is required' using errcode='55000';
  end if;
  insert into public.organization_automation_settings(
    organization_id,automation_key,enabled,mode,interval_minutes,timezone,weekdays,active_start,active_end,
    quiet_hours_enabled,quiet_start,quiet_end,ai_provider_consent,ai_cost_consent,automation_consent,
    publish_consent,send_consent,next_run_at,updated_by,updated_at
  ) values (
    org_id,target_automation_key,target_enabled,case when target_enabled then target_mode else 'off' end,
    target_interval_minutes,target_timezone,target_weekdays,target_active_start,target_active_end,
    target_quiet_enabled,target_quiet_start,target_quiet_end,target_ai_provider_consent,target_ai_cost_consent,
    target_automation_consent,false,false,
    case when target_enabled then now()+interval '1 minute' else null end,actor_user_id,now()
  ) on conflict(organization_id,automation_key) do update set
    enabled=excluded.enabled,mode=excluded.mode,interval_minutes=excluded.interval_minutes,timezone=excluded.timezone,
    weekdays=excluded.weekdays,active_start=excluded.active_start,active_end=excluded.active_end,
    quiet_hours_enabled=excluded.quiet_hours_enabled,quiet_start=excluded.quiet_start,quiet_end=excluded.quiet_end,
    ai_provider_consent=excluded.ai_provider_consent,ai_cost_consent=excluded.ai_cost_consent,
    automation_consent=excluded.automation_consent,publish_consent=false,send_consent=false,
    next_run_at=case when excluded.enabled then now()+interval '1 minute' else null end,
    updated_by=excluded.updated_by,updated_at=now()
  returning * into result;
  return result;
end
$function$;
revoke all on function public.save_automation_settings(uuid,uuid,text,boolean,text,integer,text,smallint[],time,time,boolean,time,time,boolean,boolean,boolean) from public,anon,service_role;
grant execute on function public.save_automation_settings(uuid,uuid,text,boolean,text,integer,text,smallint[],time,time,boolean,time,time,boolean,boolean,boolean) to authenticated;

notify pgrst, 'reload schema';
