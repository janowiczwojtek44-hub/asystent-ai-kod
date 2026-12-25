import { NextRequest, NextResponse } from "next/server";
import { decryptOAuthTokens } from "@/lib/integrations/token-vault.mjs";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";

export const runtime = "nodejs";

const redirectTo = (request: NextRequest, path: string) => NextResponse.redirect(new URL(path, request.url), 303);

export async function POST(request: NextRequest) {
  const origin = request.headers.get("origin");
  try {
    if (!origin || new URL(origin).origin !== request.nextUrl.origin) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  } catch {
    return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  }
  const supabase = await createClient();
  if (!supabase) return redirectTo(request, "/?access=setup");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return redirectTo(request, "/");
  const membershipResult = await getSingleOrganizationMembership(supabase, user.id);
  if (membershipResult.kind === "ambiguous") return redirectTo(request, "/workspace/select");
  if (membershipResult.kind !== "single" || !["owner", "admin"].includes(membershipResult.membership.role)) {
    return redirectTo(request, "/integrations?error=role");
  }
  const organizationId = membershipResult.membership.organization_id;
  const serviceClient = createServiceClient();
  if (!serviceClient) return redirectTo(request, "/integrations?error=configuration");
  const { data: encryptedBundle } = await serviceClient.rpc("get_google_calendar_token_bundle", { target_organization_id: organizationId, actor_user_id: user.id });
  // Wygasłego połączenia nie da się już odczytać, ale „Rozłącz” ma działać zawsze.
  let tokenToRevoke = "";
  try {
    if (typeof encryptedBundle === "string") {
      const tokens = decryptOAuthTokens(encryptedBundle, process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "", `${organizationId}:google_calendar`);
      tokenToRevoke = tokens.refresh_token || tokens.access_token;
    }
  } catch { tokenToRevoke = ""; }

  // Remove local access first. If Google's revoke endpoint is unavailable,
  // the application still stops holding and using this credential.
  const { error } = await serviceClient.rpc("disconnect_google_calendar", { target_organization_id: organizationId, actor_user_id: user.id });
  if (error) return redirectTo(request, "/integrations?error=disconnect");

  // Gmail i Kalendarz to w Google jedna zgoda. Cofamy ją dopiero, gdy nie korzysta z niej Gmail, inaczej rozłączyłby się i on.
  const { data: gmail } = await serviceClient.from("organization_integrations").select("provider").eq("organization_id", organizationId).eq("provider", "google_gmail").eq("connection_status", "connected").maybeSingle();
  let revocationPending = false;
  if (!gmail && tokenToRevoke) try {
    const revokeResponse = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token: tokenToRevoke }),
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    revocationPending = !revokeResponse.ok && revokeResponse.status !== 400;
  } catch {
    revocationPending = true;
  }
  return redirectTo(request, revocationPending
    ? "/integrations?disconnected=google_calendar&revocation=pending"
    : "/integrations?disconnected=google_calendar");
}
