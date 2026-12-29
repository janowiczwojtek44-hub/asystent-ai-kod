import { NextRequest, NextResponse } from "next/server";
import { decryptOAuthTokens, encryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { hasCalendarScopes } from "@/lib/integrations/google-calendar.mjs";
import { matchesOAuthState } from "@/lib/integrations/oauth-state.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";

const callbackPath = "/api/integrations/google/callback";
export const runtime = "nodejs";
const fail = (request: NextRequest, reason: string) => {
  const response = NextResponse.redirect(new URL(`/integrations?error=${reason}`, request.url));
  const options = { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax" as const, path: callbackPath, maxAge: 0 };
  for (const name of ["google_oauth_state", "google_oauth_organization", "google_oauth_user", "google_oauth_verifier"]) response.cookies.set(name, "", options);
  return response;
};

async function revokeProviderToken(token: string) {
  await fetch("https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  }).catch(() => undefined);
}

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return fail(request, "public_mvp_unavailable");
  if (request.nextUrl.searchParams.has("error")) return fail(request, "provider");
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const expectedState = request.cookies.get("google_oauth_state")?.value;
  const organizationId = request.cookies.get("google_oauth_organization")?.value;
  const expectedUserId = request.cookies.get("google_oauth_user")?.value;
  const verifier = request.cookies.get("google_oauth_verifier")?.value;
  const stateMatches = matchesOAuthState(state, expectedState);
  if (!code || !stateMatches || !organizationId || !expectedUserId || !verifier || !/^[A-Za-z0-9_-]{43,128}$/.test(verifier)) return fail(request, "state");

  const supabase = await createClient();
  if (!supabase) return fail(request, "setup");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== expectedUserId) return fail(request, "session");

  const { data: membership, error: membershipError } = await supabase
    .from("organization_members")
    .select("organization_id, user_id, role")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError || !membership || membership.user_id !== user.id || !["owner", "admin"].includes(membership.role)) return fail(request, "role");
  if (!await hasCustomerFeatureAccess(supabase, user.id, organizationId, "google_calendar")) return fail(request, "public_mvp_unavailable");

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const redirectUri = process.env.GOOGLE_REDIRECT_URI?.trim();
  const expectedRedirect = new URL(callbackPath, request.url).toString();
  const serviceKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!clientId || !clientSecret || !isValidEncryptionKey(encryptionKey) || !serviceKey || /placeholder|your[_-]?key|example/i.test(serviceKey) || redirectUri !== expectedRedirect) return fail(request, "configuration");

  let tokenToRevokeOnFailure: string | undefined;
  let hadExistingIntegration = false;
  try {
    const { data: existingIntegration, error: existingError } = await supabase
      .from("organization_integrations")
      .select("provider")
      .eq("organization_id", organizationId)
      .eq("provider", "google_calendar")
      .maybeSingle();
    if (existingError) return fail(request, "schema");
    hadExistingIntegration = Boolean(existingIntegration);
    let previousRefreshToken: string | undefined;
    if (existingIntegration) {
      const serviceClient = createServiceClient();
      if (!serviceClient) return fail(request, "configuration");
      const { data: existingBundle, error: bundleError } = await serviceClient.rpc("get_google_calendar_token_bundle", { target_organization_id: organizationId, actor_user_id: user.id });
      if (bundleError || typeof existingBundle !== "string") return fail(request, "storage");
      previousRefreshToken = decryptOAuthTokens(existingBundle, encryptionKey, `${organizationId}:google_calendar`).refresh_token;
    }

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, code_verifier: verifier, redirect_uri: redirectUri, grant_type: "authorization_code" }),
      signal: AbortSignal.timeout(12000),
      cache: "no-store",
    });
    if (!tokenResponse.ok) return fail(request, "exchange");
    const tokenData = await tokenResponse.json() as { access_token?: string; refresh_token?: string; token_type?: string; scope?: string; expires_in?: number };
    if (!tokenData.access_token) {
      if (!hadExistingIntegration && tokenData.refresh_token) await revokeProviderToken(tokenData.refresh_token);
      return fail(request, "exchange");
    }
    tokenToRevokeOnFailure = tokenData.refresh_token || tokenData.access_token;
    if (!hasCalendarScopes(tokenData.scope || "")) {
      if (!hadExistingIntegration) await revokeProviderToken(tokenData.refresh_token || tokenData.access_token);
      return fail(request, "scope");
    }

    const accountResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${tokenData.access_token}` },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!accountResponse.ok) {
      if (!hadExistingIntegration) await revokeProviderToken(tokenData.refresh_token || tokenData.access_token);
      return fail(request, "account");
    }
    const account = await accountResponse.json() as { email?: string; email_verified?: boolean };
    if (!account.email || account.email_verified !== true) {
      if (!hadExistingIntegration) await revokeProviderToken(tokenData.refresh_token || tokenData.access_token);
      return fail(request, "account");
    }

    const encryptedTokens = encryptOAuthTokens({
      access_token: tokenData.access_token,
      ...(tokenData.refresh_token || previousRefreshToken ? { refresh_token: tokenData.refresh_token || previousRefreshToken } : {}),
      token_type: tokenData.token_type || "Bearer",
      scope: tokenData.scope || "",
    }, encryptionKey, `${organizationId}:google_calendar`);
    const expiresAt = new Date(Date.now() + Math.max(0, tokenData.expires_in || 0) * 1000).toISOString();
    const serviceClient = createServiceClient();
    if (!serviceClient) {
      if (!hadExistingIntegration) await revokeProviderToken(tokenData.refresh_token || tokenData.access_token);
      return fail(request, "configuration");
    }
    const { error } = await serviceClient.rpc("store_google_calendar_tokens", {
      target_organization_id: organizationId,
      actor_user_id: user.id,
      account_email: account.email,
      encrypted_token_bundle: encryptedTokens,
      token_expires_at: expiresAt,
    });
    if (error) {
      await revokeProviderToken(tokenData.refresh_token || tokenData.access_token);
      return fail(request, "storage");
    }
  } catch {
    if (tokenToRevokeOnFailure && !hadExistingIntegration) await revokeProviderToken(tokenToRevokeOnFailure);
    return fail(request, "connection");
  }

  const response = NextResponse.redirect(new URL("/integrations?connected=google_calendar", request.url));
  response.cookies.set("google_oauth_state", "", { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: callbackPath, maxAge: 0 });
  response.cookies.set("google_oauth_organization", "", { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: callbackPath, maxAge: 0 });
  response.cookies.set("google_oauth_user", "", { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: callbackPath, maxAge: 0 });
  response.cookies.set("google_oauth_verifier", "", { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: callbackPath, maxAge: 0 });
  return response;
}
