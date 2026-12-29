-- AI limit and reservation rows must not cascade away with organization or user deletion.
alter table public.organization_ai_limits drop constraint organization_ai_limits_organization_id_fkey;
alter table public.organization_ai_limits add constraint organization_ai_limits_organization_id_fkey
  foreign key (organization_id) references public.organizations(id) on delete restrict;
alter table public.organization_ai_limits drop constraint organization_ai_limits_updated_by_fkey;
alter table public.organization_ai_limits add constraint organization_ai_limits_updated_by_fkey
  foreign key (updated_by) references auth.users(id) on delete restrict;
alter table public.ai_usage_reservations drop constraint ai_usage_reservations_organization_id_fkey;
alter table public.ai_usage_reservations add constraint ai_usage_reservations_organization_id_fkey
  foreign key (organization_id) references public.organizations(id) on delete restrict;
alter table public.ai_usage_reservations drop constraint ai_usage_reservations_user_id_fkey;
alter table public.ai_usage_reservations add constraint ai_usage_reservations_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete restrict;
