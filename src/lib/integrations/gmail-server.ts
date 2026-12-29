import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens, encryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import { refreshGoogleAccessToken } from "@/lib/integrations/google-calendar.mjs";
import type { OAuthTokenBundle } from "@/lib/integrations/token-vault.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess, isSystemAdministrator } from "@/lib/admin/feature-access";
import { isOutage } from "@/lib/outage";
import type { SupabaseClient } from "@supabase/supabase-js";

export type GmailSession = {
  accessToken: string;
  organizationId: string;
  userId: string;
  email: string;
};
export type GmailSessionResult = { ok: true; session: GmailSession } | { ok: false; status: number; message: string };
const failure = (status: number, message: string): GmailSessionResult => ({ ok: false, status, message });

export async function getGmailSession(): Promise<GmailSessionResult> {
  if (!arePublicConnectorsEnabled()) return failure(503, "Gmail jest niedostępny w publicznym MVP.");
  const supabase = await createClient();
  if (!supabase) return failure(503, "Supabase nie jest skonfigurowany.");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return failure(401, "Zaloguj się ponownie.");
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return failure(409, "Wybierz aktywną firmę.");
  if (membership.kind === "access-restricted") return failure(403, "Dostęp do tej firmy jest wyłączony lub wygasł.");
  if (membership.kind !== "single") return failure(403, "Nie udało się ustalić firmy.");
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) return failure(403, "Gmail może obsługiwać właściciel lub administrator firmy.");
  const organizationId = membership.membership.organization_id;
  if (!await hasCustomerFeatureAccess(supabase, user.id, organizationId, "gmail")) return failure(403, "Gmail nie jest dostępny dla tej organizacji.");
  const { data: integration, error } = await supabase.from("organization_integrations")
    .select("token_expires_at,connection_status,provider_account_email")
    .eq("organization_id", organizationId).eq("provider", "google_gmail").maybeSingle();
  if (error) return failure(503, "Brakuje lokalnej migracji Gmail lub nie można odczytać statusu połączenia.");
  if (!integration) return failure(409, "Najpierw połącz Gmail w sekcji Integracje.");
  if (integration.connection_status === "reauthorization_required") return failure(401, "Połączenie Gmail wymaga ponownej autoryzacji.");
  const service = createServiceClient();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  if (!service || !encryptionKey || !clientId || !clientSecret) return failure(503, "Brakuje serwerowej konfiguracji Gmail OAuth.");
  const { data: encrypted, error: tokenError } = await service.rpc("get_google_gmail_token_bundle", { target_organization_id: organizationId, actor_user_id: user.id });
  if (tokenError || typeof encrypted !== "string") return failure(409, "Nie znaleziono zaszyfrowanego tokenu Gmail. Połącz konto ponownie.");
  let tokens: OAuthTokenBundle;
  try { tokens = decryptOAuthTokens(encrypted, encryptionKey, `${organizationId}:google_gmail`); }
  catch { return failure(500, "Nie udało się odszyfrować tokenu Gmail."); }
  const scopes = new Set(String(tokens.scope || "").split(/\s+/));
  if (!scopes.has("https://www.googleapis.com/auth/gmail.modify") || !scopes.has("https://www.googleapis.com/auth/gmail.send")) {
    await service.rpc("set_google_gmail_connection_status", { target_organization_id: organizationId, actor_user_id: user.id, new_status: "reauthorization_required" });
    return failure(401, "Połączenie wymaga ponownej zgody na odczyt, oznaczanie i wysyłkę Gmail.");
  }
  if (!integration.token_expires_at || Date.parse(integration.token_expires_at) <= Date.now() + 60_000) {
    try {
      const refreshed = await refreshGoogleAccessToken(tokens, { clientId, clientSecret });
      const encryptedRefresh = encryptOAuthTokens(refreshed.tokens, encryptionKey, `${organizationId}:google_gmail`);
      const { error: refreshError } = await service.rpc("refresh_google_gmail_tokens", {
        target_organization_id: organizationId, actor_user_id: user.id,
        encrypted_token_bundle: encryptedRefresh, token_expires_at: refreshed.expiresAt,
      });
      if (refreshError) return failure(503, "Odświeżono token Gmail, ale nie udało się go bezpiecznie zapisać.");
      tokens = refreshed.tokens;
    } catch (refreshError) {
      const code = refreshError && typeof refreshError === "object" && "code" in refreshError ? String(refreshError.code) : "";
      if (code === "reauthorization_required") {
        await service.rpc("set_google_gmail_connection_status", { target_organization_id: organizationId, actor_user_id: user.id, new_status: "reauthorization_required" });
        return failure(401, "Google wymaga ponownego połączenia Gmail.");
      }
      return failure(502, "Nie udało się odświeżyć dostępu Gmail.");
    }
  }
  return { ok: true, session: { accessToken: tokens.access_token, organizationId, userId: user.id, email: integration.provider_account_email } };
}

/** Czytanie poczty wymaga Skrzynki w planie. Samo wysyłanie potwierdzeń działa też w planie z Kalendarzem (MAILBOX_FEATURES). `null`: uprawnienie sprawdził już wywołujący. */
export async function getGmailAutomationAccess(organizationId: string, userId: string, features: readonly string[] | null = ["gmail"]): Promise<{ ok: true; accessToken: string; email: string } | { ok: false; code: string }> {
  if (!arePublicConnectorsEnabled()) return { ok: false, code: "connectors_disabled" };
  const service = createServiceClient() as SupabaseClient | null;
  if (!service) return { ok: false, code: "server_configuration_missing" };
  const [{ data: member, error: memberError }, { data: integration, error: integrationError }, allowed] = await Promise.all([
    service.from("organization_members").select("role").eq("organization_id", organizationId).eq("user_id", userId).maybeSingle(),
    service.from("organization_integrations").select("token_expires_at,connection_status,provider_account_email").eq("organization_id", organizationId).eq("provider", "google_gmail").maybeSingle(),
    Promise.all((features || []).map(feature => service.rpc("system_admin_resolve_feature_access", { target_organization_id: organizationId, target_user_id: userId, feature }))),
  ]);
  // Baza chwilowo nie odpowiada: to nie znaczy, że firma straciła dostęp albo odłączyła Gmaila.
  if ([memberError, integrationError, ...allowed.map(answer => answer.error)].some(isOutage)) return { ok: false, code: "database_unavailable" };
  if (memberError || !member || !["owner", "admin"].includes(member.role)) return { ok: false, code: "organization_access_denied" };
  if (features && !allowed.some(({ data, error }) => !error && data === true) && !await isSystemAdministrator(userId, service)) return { ok: false, code: "gmail_feature_disabled" };
  if (integrationError || !integration) return { ok: false, code: "gmail_not_connected" };
  if (integration.connection_status !== "connected") return { ok: false, code: "gmail_reauthorization_required" };
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  if (!encryptionKey || !clientId || !clientSecret) return { ok: false, code: "gmail_server_configuration_missing" };
  const { data: encrypted, error: tokenError } = await service.rpc("get_google_gmail_token_bundle", { target_organization_id: organizationId, actor_user_id: userId });
  if (isOutage(tokenError)) return { ok: false, code: "database_unavailable" };
  if (tokenError || typeof encrypted !== "string") return { ok: false, code: "gmail_token_unavailable" };
  let tokens: OAuthTokenBundle;
  try { tokens = decryptOAuthTokens(encrypted, encryptionKey, `${organizationId}:google_gmail`); }
  catch { return { ok: false, code: "gmail_token_decrypt_failed" }; }
  const scopes = new Set(String(tokens.scope || "").split(/\s+/));
  if (!scopes.has("https://www.googleapis.com/auth/gmail.readonly") && !scopes.has("https://www.googleapis.com/auth/gmail.modify")) {
    await service.rpc("set_google_gmail_connection_status", { target_organization_id: organizationId, actor_user_id: userId, new_status: "reauthorization_required" });
    return { ok: false, code: "gmail_read_scope_missing" };
  }
  if (!integration.token_expires_at || Date.parse(integration.token_expires_at) <= Date.now() + 60_000) {
    try {
      const refreshed = await refreshGoogleAccessToken(tokens, { clientId, clientSecret });
      const encryptedRefresh = encryptOAuthTokens(refreshed.tokens, encryptionKey, `${organizationId}:google_gmail`);
      const { error } = await service.rpc("refresh_google_gmail_tokens", { target_organization_id: organizationId, actor_user_id: userId, encrypted_token_bundle: encryptedRefresh, token_expires_at: refreshed.expiresAt });
      if (error) return { ok: false, code: "gmail_token_refresh_store_failed" };
      tokens = refreshed.tokens;
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      if (code === "reauthorization_required") await service.rpc("set_google_gmail_connection_status", { target_organization_id: organizationId, actor_user_id: userId, new_status: "reauthorization_required" });
      return { ok: false, code: code === "reauthorization_required" ? code : "gmail_token_refresh_failed" };
    }
  }
  return { ok: true, accessToken: tokens.access_token, email: integration.provider_account_email || "" };
}

/**
 * Usuwa połączenie Gmaila przez Google. Zgodę w Google cofamy tylko wtedy, gdy nie korzysta z niej Kalendarz Google:
 * to ta sama aplikacja, więc cofnięcie rozłączyłoby też kalendarz.
 */
export async function disconnectGoogleGmail(service: SupabaseClient, organizationId: string, userId: string): Promise<{ ok: boolean; revocationPending: boolean }> {
  let revoked = false;
  const key = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const { data: calendar } = await service.from("organization_integrations").select("provider").eq("organization_id", organizationId).eq("provider", "google_calendar").eq("connection_status", "connected").maybeSingle();
  if (key && !calendar) {
    const { data: encrypted } = await service.rpc("get_google_gmail_token_bundle", { target_organization_id: organizationId, actor_user_id: userId });
    if (typeof encrypted === "string") {
      try {
        const token = decryptOAuthTokens(encrypted, key, `${organizationId}:google_gmail`);
        const result = await fetch("https://oauth2.googleapis.com/revoke", {
          method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: token.refresh_token || token.access_token }),
          signal: AbortSignal.timeout(10000), cache: "no-store",
        });
        revoked = result.ok;
      } catch { revoked = false; }
    }
  }
  const { error } = await service.rpc("disconnect_google_gmail", { target_organization_id: organizationId, actor_user_id: userId });
  return { ok: !error, revocationPending: !calendar && !revoked };
}
