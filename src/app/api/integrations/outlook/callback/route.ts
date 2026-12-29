import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { encryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { matchesOAuthState } from "@/lib/integrations/oauth-state.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { reviewNewMailbox } from "@/lib/inbox/review-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const callbackPath = "/api/integrations/outlook/callback";
const cookieNames = ["outlook_oauth_state","outlook_oauth_verifier","outlook_oauth_organization","outlook_oauth_user"];
function finish(request: NextRequest, error?: string, path = "/integrations?connected=outlook") {
  const response = NextResponse.redirect(new URL(error ? `/integrations?error=${encodeURIComponent(error)}` : path, request.url));
  for (const name of cookieNames) response.cookies.set(name, "", { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax", path: callbackPath, maxAge: 0 });
  return response;
}

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return finish(request, "public_mvp_unavailable");
  const query = request.nextUrl.searchParams;
  if (query.get("error")) return finish(request, "outlook_denied");
  const state = query.get("state") || "";
  const code = query.get("code") || "";
  const expectedState = request.cookies.get("outlook_oauth_state")?.value || "";
  const verifier = request.cookies.get("outlook_oauth_verifier")?.value || "";
  const organizationId = request.cookies.get("outlook_oauth_organization")?.value || "";
  const actorId = request.cookies.get("outlook_oauth_user")?.value || "";
  if (!matchesOAuthState(state, expectedState) || !code || code.length > 4096 || !organizationId || !actorId || !verifier) return finish(request, "outlook_state");
  const supabase = await createClient();
  if (!supabase) return finish(request, "outlook_configuration");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== actorId) return finish(request, "outlook_session");
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single" || membership.membership.organization_id !== organizationId || !(membership.membership.role === "owner" || membership.membership.role === "admin")) return finish(request, "outlook_workspace");
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim() || "";
  const clientSecret = process.env.MICROSOFT_CLIENT_SECRET?.trim() || "";
  const redirectUri = process.env.MICROSOFT_OUTLOOK_REDIRECT_URI?.trim() || "";
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const service = createServiceClient();
  if (!clientId || !clientSecret || redirectUri !== new URL(callbackPath, request.url).toString() || !service || !isValidEncryptionKey(encryptionKey)) return finish(request, "outlook_configuration");
  try {
    const tokenResponse = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
      method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, cache: "no-store", signal: AbortSignal.timeout(15000),
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier, scope: "openid profile email offline_access User.Read Mail.ReadWrite Mail.Send" }),
    });
    const token = await tokenResponse.json() as { access_token?: string; refresh_token?: string; token_type?: string; scope?: string; expires_in?: number };
    if (!tokenResponse.ok || !token.access_token || !token.refresh_token) return finish(request, "outlook_exchange");
    const granted = new Set(String(token.scope || "").toLowerCase().split(/\s+/));
    if (!["mail.readwrite", "mail.send", "user.read"].every(scope => granted.has(scope))) return finish(request, "outlook_scope");
    const meResponse = await fetch("https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName", { headers: { Authorization: `Bearer ${token.access_token}` }, cache: "no-store", signal: AbortSignal.timeout(10000) });
    const me = await meResponse.json() as { id?: string; displayName?: string; mail?: string; userPrincipalName?: string };
    const email = (me.mail || me.userPrincipalName || "").toLowerCase();
    if (!meResponse.ok || !me.id || !email.includes("@")) return finish(request, "outlook_account");
    const encrypted = encryptOAuthTokens({ access_token: token.access_token, refresh_token: token.refresh_token, token_type: token.token_type || "Bearer", scope: token.scope || "", account_id: me.id, account_email: email }, encryptionKey, `${organizationId}:microsoft_outlook`);
    const { error } = await service.rpc("store_inbox_provider_connection", { target_organization_id: organizationId, actor_user_id: user.id, target_provider: "microsoft_outlook", account_name: me.displayName || email, account_email: email, encrypted_token_bundle: encrypted, token_expires_at: new Date(Date.now() + Math.max(60, token.expires_in || 3600) * 1000).toISOString() });
    if (error) return finish(request, "outlook_storage");
    return finish(request, undefined, await reviewNewMailbox(service, supabase, organizationId, user.id, "other_email") ? "/inbox/waiting" : undefined);
  } catch { return finish(request, "outlook_connection"); }
}
