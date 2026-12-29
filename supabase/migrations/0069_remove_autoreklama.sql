-- Autoreklama (manual Facebook group ad drafts) is removed. Meta closed the
-- Groups API in 2024, so the module could only ever copy text to the clipboard.
-- Group-tailored copy now lives in the Social Media editor and is not stored.
-- Historic ai_usage rows keep their autoreklama_* feature keys for statistics.

drop trigger if exists social_media_asset_ad_draft_restrict_delete on public.social_media_assets;
drop trigger if exists organization_ad_draft_media_guard on public.organization_ad_drafts;
drop trigger if exists organization_ad_draft_audit on public.organization_ad_drafts;

drop table if exists public.organization_ad_draft_history;
drop table if exists public.organization_ad_drafts;
drop table if exists public.organization_ad_groups;

drop function if exists public.prevent_deleting_attached_ad_media();
drop function if exists public.validate_organization_ad_draft_media();
drop function if exists public.audit_organization_ad_draft_change();

update public.system_admin_packages
set feature_keys = array_remove(feature_keys, 'autoreklama')
where 'autoreklama' = any(feature_keys);

delete from public.user_feature_overrides where feature_key = 'autoreklama';
delete from public.organization_feature_entitlements where feature_key = 'autoreklama';
delete from public.system_feature_flags where feature_key = 'autoreklama';
