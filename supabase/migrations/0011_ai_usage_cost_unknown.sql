-- Usage costs remain unknown until a versioned provider price table is configured.
-- Preserve existing usage rows; only allow the estimate to be NULL.
do $preflight$
begin
  if to_regclass('public.ai_usage') is null then
    raise exception '0011 requires public.ai_usage from migration 0007';
  end if;
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'ai_usage'
      and column_name = 'estimated_cost_usd' and is_nullable = 'YES'
  ) then
    raise exception 'ai_usage.estimated_cost_usd is already nullable; reconcile migration history';
  end if;
end
$preflight$;

alter table public.ai_usage alter column estimated_cost_usd drop not null;
comment on column public.ai_usage.estimated_cost_usd is
  'Nullable estimate; NULL means pricing was not configured when the event was recorded.';
