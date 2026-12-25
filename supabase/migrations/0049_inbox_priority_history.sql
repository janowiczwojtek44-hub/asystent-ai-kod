-- Make manual priority changes explicit in the immutable case history.
do $preflight$
begin
  if to_regclass('public.inbox_case_history') is null
    or not exists(select 1 from pg_constraint where conrelid='public.inbox_case_history'::regclass and conname='inbox_case_history_event_type_check') then
    raise exception '0049 requires the intelligent inbox history constraint';
  end if;
end
$preflight$;
alter table public.inbox_case_history drop constraint inbox_case_history_event_type_check;
alter table public.inbox_case_history add constraint inbox_case_history_event_type_check
  check (event_type in ('classified','category_changed','priority_changed','status_changed','handoff','reply_drafted','reply_approved','reply_sent','reply_failed','payment_confirmed'));
notify pgrst,'reload schema';
