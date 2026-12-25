-- Record AI-assisted Gmail reply drafts as a distinct, tenant-scoped operation.
alter table public.ai_usage drop constraint if exists ai_usage_operation_check;
alter table public.ai_usage add constraint ai_usage_operation_check
  check(operation in ('generation','revision','reply_suggestion'));
