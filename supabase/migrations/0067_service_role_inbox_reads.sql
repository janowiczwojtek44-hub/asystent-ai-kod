-- The server (service_role) processes inbox messages, webhooks and mailbox
-- polling without a user session. It must read the tenant's integration
-- status, connected Meta pages, inbox categories/settings and approved
-- knowledge, and update integration sync status. Without these grants Gmail
-- "Sprawdź teraz", the Meta webhook and background AI processing fail.
-- Additive: service_role is the trusted server role; nothing is exposed to
-- anon or authenticated, and RLS for end users is unchanged.
grant select, update on public.organization_integrations to service_role;
grant select on public.organization_meta_pages to service_role;
grant select on public.inbox_categories to service_role;
grant select on public.inbox_channel_settings to service_role;
grant select on public.organization_ai_knowledge to service_role;
notify pgrst,'reload schema';
