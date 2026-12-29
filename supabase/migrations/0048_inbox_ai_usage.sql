-- Account inbox classification in the existing BYOK usage ledger.
do $preflight$
begin
  if to_regclass('public.ai_usage') is null or to_regclass('public.inbox_cases') is null then
    raise exception '0048 requires AI usage and intelligent inbox migrations';
  end if;
  if exists(select 1 from public.ai_usage where operation not in ('generation','revision','reply_suggestion')) then
    raise exception 'Unexpected AI usage operation exists; reconcile before extending the allow-list';
  end if;
end
$preflight$;
alter table public.ai_usage drop constraint if exists ai_usage_operation_check;
alter table public.ai_usage add constraint ai_usage_operation_check
  check(operation in ('generation','revision','reply_suggestion','inbox_classification'));
alter table public.ai_usage drop constraint if exists ai_usage_feature_check;
alter table public.ai_usage add constraint ai_usage_feature_check
  check(feature in ('content_generation','social_post_revision','autoreklama_generation','autoreklama_revision','gmail_reply_suggestion','scheduled_social_suggestion','inbox_classification','unclassified'));
notify pgrst,'reload schema';
