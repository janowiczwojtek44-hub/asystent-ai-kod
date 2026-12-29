import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { encryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { matchesOAuthState } from "@/lib/integrations/oauth-state.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess, MAILBOX_FEATURES } from "@/lib/admin/feature-access";
import { reviewNewMailbox } from "@/lib/inbox/review-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const callbackPath = "/api/integrations/gmail/callback";
const clearCookies = (response: NextResponse, secure: boolean) => {
  const options = { httpOnly: true, secure, sameSite: "lax" as const, path: callbackPath, maxAge: 0 };
  for (const name of ["gmail_oauth_state", "gmail_oauth_verifier", "gmail_oauth_organization", "gmail_oauth_user"]) response.cookies.set(name, "", options);
};
const fail = (request: NextRequest, reason: string) => {
  const response = NextResponse.redirect(new URL(`/integrations?error=${reason}`, request.url));
  clearCookies(response, request.nextUrl.protocol === "https:");
  return response;
};

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return fail(request, "public_mvp_unavailable");
  if (request.nextUrl.searchParams.has("error")) return fail(request, "gmail_denied");
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const orgId = request.cookies.get("gmail_oauth_organization")?.value;
  const userId = request.cookies.get("gmail_oauth_user")?.value;
  const verifier = request.cookies.get("gmail_oauth_verifier")?.value;
  if (!code || code.length > 4096 || !matchesOAuthState(state || "", request.cookies.get("gmail_oauth_state")?.value || "") || !orgId || !userId || !verifier) return fail(request, "gmail_state");

  const supabase = await createClient();
  if (!supabase) return fail(request, "gmail_configuration");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== userId) return fail(request, "gmail_session");
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single" || membership.membership.organization_id !== orgId) return fail(request, "gmail_workspace");
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) return fail(request, "role");

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
  if (!await hasCustomerFeatureAccess(supabase, user.id, orgId, MAILBOX_FEATURES)) return fail(request, "public_mvp_unavailable");
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
  const redirectUri = process.env.GOOGLE_GMAIL_REDIRECT_URI?.trim() || "";
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const service = createServiceClient();
  if (!clientId || !clientSecret || !service || !isValidEncryptionKey(encryptionKey) || redirectUri !== new URL(callbackPath, request.url).toString()) return fail(request, "gmail_configuration");

  try {
    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, code_verifier: verifier, redirect_uri: redirectUri, grant_type: "authorization_code" }),
      signal: AbortSignal.timeout(12000), cache: "no-store",
    });
    const token = await tokenResponse.json().catch(() => null) as { access_token?: string; refresh_token?: string; token_type?: string; scope?: string; expires_in?: number } | null;
    if (!tokenResponse.ok || typeof token?.access_token !== "string") return fail(request, "gmail_exchange");
    const scopes = new Set((token.scope || "").split(/\s+/).filter(Boolean));
    if (!["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"].every(scope => scopes.has(scope))) {
      return fail(request, "gmail_scope");
    }

    const identityResponse = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { authorization: `Bearer ${token.access_token}` }, signal: AbortSignal.timeout(10000), cache: "no-store",
    });
    const identity = await identityResponse.json().catch(() => null) as { email?: string; email_verified?: boolean } | null;
    if (!identityResponse.ok || !identity?.email || identity.email_verified !== true) return fail(request, "gmail_account");

    let previousRefreshToken = "";
    const { data: existing, error: existingError } = await supabase.from("organization_integrations")
      .select("provider").eq("organization_id", orgId).eq("provider", "google_gmail").maybeSingle();
    if (existingError) return fail(request, "gmail_schema");
    if (existing) {
      const { data: encrypted, error } = await service.rpc("get_google_gmail_token_bundle", { target_organization_id: orgId, actor_user_id: user.id });
      if (error || typeof encrypted !== "string") return fail(request, "gmail_storage");
      const { decryptOAuthTokens } = await import("@/lib/integrations/token-vault.mjs");
      previousRefreshToken = decryptOAuthTokens(encrypted, encryptionKey, `${orgId}:google_gmail`).refresh_token || "";
    }

    if (!token.refresh_token && !previousRefreshToken) return fail(request, "gmail_refresh_token");
    const encryptedTokens = encryptOAuthTokens({
      access_token: token.access_token,
      ...(token.refresh_token || previousRefreshToken ? { refresh_token: token.refresh_token || previousRefreshToken } : {}),
      token_type: token.token_type || "Bearer", scope: token.scope || "", account_email: identity.email,
    }, encryptionKey, `${orgId}:google_gmail`);
    const expiresAt = new Date(Date.now() + Math.max(0, Number(token.expires_in) || 0) * 1000).toISOString();
    const { error: storeError } = await service.rpc("store_google_gmail_tokens", {
      target_organization_id: orgId, actor_user_id: user.id, account_email: identity.email,
      encrypted_token_bundle: encryptedTokens, token_expires_at: expiresAt,
    });
    if (storeError) {
      console.error("Gmail token storage failed", { code: storeError.code });
      return fail(request, "gmail_storage");
    }
  } catch {
    return fail(request, "gmail_connection");
  }
  const review = await reviewNewMailbox(service, supabase, orgId, user.id, "gmail");
  const response = NextResponse.redirect(new URL(review ? "/inbox/waiting" : "/integrations?connected=google_gmail", request.url));
  clearCookies(response, request.nextUrl.protocol === "https:");
  return response;
}
