import "server-only";
import { getInboxActor } from "@/lib/inbox/actor";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens, encryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import type { OAuthTokenBundle } from "@/lib/integrations/token-vault.mjs";
import { isOutage, SHORT_BREAK } from "@/lib/outage";

export type OutlookSession = { accessToken: string; organizationId: string; userId: string; email: string };
export type OutlookSessionResult = { ok: true; session: OutlookSession } | { ok: false; status: number; message: string };

export async function getOutlookSession(): Promise<OutlookSessionResult> {
  const context = await getInboxActor();
  if (!context.ok) return context;
  const { organizationId, userId } = context.actor;
  const access = await getOutlookAccessForOrganization(organizationId, userId);
  if (!access.ok) return { ok: false, status: access.status, message: access.message };
  return { ok: true, session: { accessToken: access.accessToken, organizationId, userId, email: access.email } };
}

/** Server-side Outlook access for a verified owner/admin (used by the UI and by background inbox processing). */
export async function getOutlookAccessForOrganization(organizationId: string, userId: string): Promise<{ ok: true; accessToken: string; email: string } | { ok: false; status: number; message: string }> {
  const service = createServiceClient();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim() || "";
  if (!service || !encryptionKey || !clientId || !clientSecret) return { ok: false, status: 503, message: "Brakuje serwerowej konfiguracji Microsoft OAuth." };
  const { data: integration, error } = await service.from("organization_integrations").select("connection_status,provider_account_email,provider_account_name,token_expires_at")
    .eq("organization_id", organizationId).eq("provider", "microsoft_outlook").maybeSingle();
  if (isOutage(error)) return { ok: false, status: 503, message: SHORT_BREAK };
  if (error || !integration) return { ok: false, status: 409, message: "Najpierw połącz Microsoft Outlook w Integracjach." };
  if (integration.connection_status !== "connected") return { ok: false, status: 401, message: "Połączenie Outlook wymaga ponownej autoryzacji." };
  const { data: encrypted, error: tokenError } = await service.rpc("get_inbox_provider_token_bundle", { target_organization_id: organizationId, actor_user_id: userId, target_provider: "microsoft_outlook" });
  if (isOutage(tokenError)) return { ok: false, status: 503, message: SHORT_BREAK };
  if (tokenError || typeof encrypted !== "string") return { ok: false, status: 409, message: "Nie znaleziono zaszyfrowanego tokenu Outlook. Połącz konto ponownie." };
  let tokens: OAuthTokenBundle;
  try { tokens = decryptOAuthTokens(encrypted, encryptionKey, `${organizationId}:microsoft_outlook`); }
  catch { return { ok: false, status: 500, message: "Nie udało się odszyfrować tokenu Outlook." }; }
  if (!integration.token_expires_at || Date.parse(integration.token_expires_at) <= Date.now() + 60_000) {
    if (!tokens.refresh_token) return { ok: false, status: 401, message: "Microsoft nie zwrócił tokenu odświeżania. Połącz Outlook ponownie." };
    try {
      const response = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, cache: "no-store", signal: AbortSignal.timeout(15000),
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: tokens.refresh_token, scope: "openid profile email offline_access User.Read Mail.ReadWrite Mail.Send" }) });
      const refreshed = await response.json() as { access_token?: string; refresh_token?: string; token_type?: string; scope?: string; expires_in?: number };
      if (!response.ok || !refreshed.access_token) return { ok: false, status: response.status === 400 ? 401 : 502, message: "Nie udało się odświeżyć sesji Outlook. Połącz konto ponownie." };
      tokens = { ...tokens, access_token: refreshed.access_token, refresh_token: refreshed.refresh_token || tokens.refresh_token, token_type: refreshed.token_type || "Bearer", scope: refreshed.scope || tokens.scope };
      const encryptedRefresh = encryptOAuthTokens(tokens, encryptionKey, `${organizationId}:microsoft_outlook`);
      const { error: saveError } = await service.rpc("store_inbox_provider_connection", { target_organization_id: organizationId, actor_user_id: userId, target_provider: "microsoft_outlook", account_name: integration.provider_account_name || integration.provider_account_email, account_email: integration.provider_account_email, encrypted_token_bundle: encryptedRefresh, token_expires_at: new Date(Date.now() + Math.max(60, refreshed.expires_in || 3600) * 1000).toISOString() });
      if (saveError) return { ok: false, status: 503, message: "Odświeżono Outlook, ale nie udało się bezpiecznie zapisać tokenu." };
    } catch { return { ok: false, status: 502, message: "Nie udało się odświeżyć dostępu Outlook." }; }
  }
  return { ok: true, accessToken: tokens.access_token, email: integration.provider_account_email || "" };
}
