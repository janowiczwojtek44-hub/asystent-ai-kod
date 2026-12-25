import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptOAuthTokens, encryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import type { OAuthTokenBundle } from "@/lib/integrations/token-vault.mjs";
import { getGoogleFreeBusy, hasCalendarScopes, refreshGoogleAccessToken, resolveSoleManagedOrganization } from "@/lib/integrations/google-calendar.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";

export type CalendarSession = {
  supabase: NonNullable<Awaited<ReturnType<typeof createClient>>>;
  service: NonNullable<ReturnType<typeof createServiceClient>>;
  userId: string;
  organizationId: string;
  calendarId: string | null;
  accessToken: string;
};

export type CalendarSessionResult = { ok: true; session: CalendarSession } | { ok: false; status: number; code: string; message: string };
const error = (status: number, code: string, message: string): Extract<CalendarSessionResult, { ok: false }> => ({ ok: false, status, code, message });

export async function getGoogleCalendarSession(): Promise<CalendarSessionResult> {
  if (!arePublicConnectorsEnabled()) return error(503, "public_mvp_unavailable", "Google Calendar jest niedostępny w publicznym MVP.");
  const supabase = await createClient();
  if (!supabase) return error(503, "supabase_setup", "Supabase nie jest skonfigurowany.");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return error(401, "unauthenticated", "Zaloguj się ponownie.");

  const membershipResult = await getSingleOrganizationMembership(supabase, user.id);
  if (membershipResult.kind === "ambiguous") return error(409, "workspace_ambiguous", "Wybierz aktywną firmę przed użyciem kalendarza.");
  if (membershipResult.kind !== "single") return error(403, "workspace_missing", "Nie udało się ustalić firmy przypisanej do konta.");
  const organizationId = resolveSoleManagedOrganization([{ ...membershipResult.membership, user_id: user.id }], user.id);
  if (!organizationId) return error(403, "role_forbidden", "Do obsługi kalendarza wymagane są uprawnienia właściciela lub administratora.");
  if (!await hasCustomerFeatureAccess(supabase, user.id, organizationId, "google_calendar")) return error(403, "feature_unavailable", "Google Calendar nie jest dostępny dla tej organizacji.");

  const { data: integration, error: integrationError } = await supabase.from("organization_integrations")
    .select("selected_calendar_id,token_expires_at,connection_status")
    .eq("organization_id", organizationId).eq("provider", "google_calendar").maybeSingle();
  if (integrationError) return error(integrationError.code === "PGRST205" || integrationError.code === "42P01" ? 503 : 500, "integration_schema", "Nie można odczytać połączenia Google. Sprawdź migrację 0004 i polityki RLS.");
  if (!integration) return error(409, "not_connected", "Najpierw połącz konto Google w sekcji Integracje.");
  if (integration.connection_status === "reauthorization_required") return error(401, "reauthorization_required", "Połączenie Google wymaga ponownej autoryzacji.");

  const service = createServiceClient();
  const access = await openCalendarAccess(service, organizationId, user.id, integration.token_expires_at);
  if (!access.ok) return access;
  return { ok: true, session: { supabase, service: service!, userId: user.id, organizationId, calendarId: integration.selected_calendar_id, accessToken: access.accessToken } };
}

export async function setGoogleConnectionStatus(service: NonNullable<ReturnType<typeof createServiceClient>>, organizationId: string, userId: string, status: "connected" | "reauthorization_required" | "error") {
  await service.rpc("set_google_calendar_connection_status", { target_organization_id: organizationId, actor_user_id: userId, new_status: status });
}

export async function acquireGoogleCalendarBookingLock(session: CalendarSession, calendarId: string) {
  const lockToken = randomUUID();
  const { data, error: lockError } = await session.service.rpc("acquire_google_calendar_booking_lock", {
    target_organization_id: session.organizationId,
    actor_user_id: session.userId,
    target_calendar_id: calendarId,
    target_lock_token: lockToken,
  });
  if (lockError) throw new Error("booking_lock_unavailable");
  return data === true ? lockToken : null;
}

export async function releaseGoogleCalendarBookingLock(session: CalendarSession, calendarId: string, lockToken: string) {
  const { error: releaseError } = await session.service.rpc("release_google_calendar_booking_lock", {
    target_organization_id: session.organizationId,
    actor_user_id: session.userId,
    target_calendar_id: calendarId,
    target_lock_token: lockToken,
  });
  if (releaseError) throw new Error("booking_lock_release_failed");
}

export async function handleGoogleCalendarError(errorValue: unknown, session: CalendarSession) {
  const code = errorValue && typeof errorValue === "object" && "code" in errorValue ? String(errorValue.code) : "google_unavailable";
  const status = errorValue && typeof errorValue === "object" && "status" in errorValue ? Number(errorValue.status) : 502;
  if (code === "reauthorization_required") await setGoogleConnectionStatus(session.service, session.organizationId, session.userId, "reauthorization_required");
  const messages: Record<string, string> = {
    calendar_selection_required: "Wybierz kalendarz Google, z którego aplikacja ma korzystać.",
    reauthorization_required: "Połączenie z Google wygasło. Połącz konto ponownie.",
    slot_unavailable: "Ten termin jest zajęty w Google Calendar. Wybierz inny czas.",
    google_forbidden: "Google odmówił dostępu. Sprawdź uprawnienia kalendarza.",
    calendar_not_found: "Wybrany kalendarz lub wydarzenie nie jest już dostępne.",
    google_conflict: "Google zgłosił konflikt zmian. Odśwież widok i spróbuj ponownie.",
    write_unconfirmed: "Google nie potwierdził zapisu. Rezerwacja nie została potwierdzona.",
    idempotency_conflict: "Ten klucz żądania został już użyty dla innego wydarzenia.",
  };
  return { status, code, message: messages[code] || "Google Calendar jest chwilowo niedostępny." };
}

/** Token dostępu do Kalendarza Google danej firmy: odszyfrowany i w razie potrzeby odświeżony. */
async function openCalendarAccess(service: ReturnType<typeof createServiceClient>, organizationId: string, userId: string, tokenExpiresAt: string | null): Promise<{ ok: true; accessToken: string } | Extract<CalendarSessionResult, { ok: false }>> {
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  if (!service || !encryptionKey || !process.env.GOOGLE_CLIENT_ID?.trim() || !process.env.GOOGLE_CLIENT_SECRET?.trim()) return error(503, "server_configuration", "Brakuje serwerowej konfiguracji tokenów Google.");
  const { data: encrypted, error: tokenError } = await service.rpc("get_google_calendar_token_bundle", { target_organization_id: organizationId, actor_user_id: userId });
  if (tokenError || typeof encrypted !== "string") return error(409, "token_missing", "Nie znaleziono bezpiecznego tokenu Google. Połącz konto ponownie.");

  let tokens: OAuthTokenBundle;
  try { tokens = decryptOAuthTokens(encrypted, encryptionKey, `${organizationId}:google_calendar`); }
  catch { return error(500, "token_storage_error", "Nie udało się odszyfrować połączenia. Sprawdź klucz OAUTH_TOKEN_ENCRYPTION_KEY."); }
  if (!hasCalendarScopes(String(tokens.scope || ""))) {
    await setGoogleConnectionStatus(service, organizationId, userId, "reauthorization_required");
    return error(401, "reauthorization_required", "Połączenie wymaga ponownej autoryzacji z dostępem do listy kalendarzy i dostępności.");
  }

  let accessToken = String(tokens.access_token || "");
  if (!accessToken) return error(401, "reauthorization_required", "Brak tokenu dostępu Google. Połącz konto ponownie.");
  if (!tokenExpiresAt || Date.parse(tokenExpiresAt) <= Date.now() + 60_000) {
    try {
      const refreshed = await refreshGoogleAccessToken(tokens, { clientId: process.env.GOOGLE_CLIENT_ID!.trim(), clientSecret: process.env.GOOGLE_CLIENT_SECRET!.trim() });
      const encryptedRefresh = encryptOAuthTokens(refreshed.tokens, encryptionKey, `${organizationId}:google_calendar`);
      const { error: refreshError } = await service.rpc("refresh_google_calendar_tokens", {
        target_organization_id: organizationId, actor_user_id: userId,
        encrypted_token_bundle: encryptedRefresh, token_expires_at: refreshed.expiresAt,
      });
      if (refreshError) return error(500, "token_refresh_storage", "Odświeżono dostęp, ale nie udało się bezpiecznie zapisać nowego tokenu.");
      accessToken = String(refreshed.tokens.access_token);
    } catch (refreshError) {
      if (refreshError instanceof Error && "code" in refreshError && refreshError.code === "reauthorization_required") {
        await setGoogleConnectionStatus(service, organizationId, userId, "reauthorization_required");
        return error(401, "reauthorization_required", "Google wymaga ponownego połączenia konta.");
      }
      return error(502, "google_unavailable", "Nie udało się odświeżyć dostępu do Google.");
    }
  }
  return { ok: true, accessToken };
}

/** Zajęte terminy z Google, żeby nie proponować ich klientom. Błąd Google nie blokuje rezerwacji: zwracamy pustą listę. */
export async function loadGoogleBusy(organizationId: string, userId: string, range: { start: string; end: string }): Promise<Array<{ start: string; end: string }>> {
  if (!arePublicConnectorsEnabled()) return [];
  const service = createServiceClient();
  if (!service) return [];
  try {
    const { data } = await service.from("organization_integrations").select("selected_calendar_id,token_expires_at,connection_status").eq("organization_id", organizationId).eq("provider", "google_calendar").maybeSingle();
    if (data?.connection_status !== "connected" || !data.selected_calendar_id) return [];
    const access = await openCalendarAccess(service, organizationId, userId, data.token_expires_at);
    return access.ok ? await getGoogleFreeBusy(access.accessToken, data.selected_calendar_id, { timeMin: range.start, timeMax: range.end }) : [];
  } catch { return []; }
}
