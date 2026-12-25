import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { encryptOAuthTokens, isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { matchesOAuthState } from "@/lib/integrations/oauth-state.mjs";
import { canPublishToMetaPage, discoverMetaPages, exchangeMetaAuthorizationCode, getMetaGrantedPermissions, getMetaIdentity, metaPagePublicMetadata, revokeMetaPermissions, subscribeMetaPageWebhooks } from "@/lib/integrations/meta-graph.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess, META_FEATURES } from "@/lib/admin/feature-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const callbackPath = "/api/integrations/meta/callback";
const clearCookies = (response: NextResponse, secure: boolean) => {
  const options = { httpOnly: true, secure, sameSite: "lax" as const, path: callbackPath, maxAge: 0 };
  response.cookies.set("meta_oauth_state", "", options);
  response.cookies.set("meta_oauth_organization", "", options);
  response.cookies.set("meta_oauth_user", "", options);
};
const redirectError = (request: NextRequest, code: string) => {
  const response = NextResponse.redirect(new URL(`/integrations?error=${encodeURIComponent(code)}`, request.url));
  clearCookies(response, request.nextUrl.protocol === "https:");
  return response;
};

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return redirectError(request, "public_mvp_unavailable");
  const state = request.nextUrl.searchParams.get("state");
  const code = request.nextUrl.searchParams.get("code");
  const oauthError = request.nextUrl.searchParams.get("error");
  const cookieState = request.cookies.get("meta_oauth_state")?.value;
  const organizationId = request.cookies.get("meta_oauth_organization")?.value;
  const startedBy = request.cookies.get("meta_oauth_user")?.value;
  if (oauthError) return redirectError(request, "meta_denied");
  if (!matchesOAuthState(state || "", cookieState || "") || !organizationId || !startedBy || !code || code.length > 4096) return redirectError(request, "meta_state");

  const supabase = await createClient();
  if (!supabase) return redirectError(request, "meta_configuration");
  const { data: { user } } = await supabase.auth.getUser();
  if (!user || user.id !== startedBy) return redirectError(request, "meta_session");
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single" || membership.membership.organization_id !== organizationId) return redirectError(request, "meta_workspace");
  if (!await hasCustomerFeatureAccess(supabase, user.id, organizationId, META_FEATURES)) return redirectError(request, "public_mvp_unavailable");
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) return redirectError(request, "role");

  const appId = process.env.META_APP_ID?.trim() || "";
  const appSecret = process.env.META_APP_SECRET?.trim() || "";
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const redirectUri = process.env.META_REDIRECT_URI?.trim() || "";
  const expectedRedirect = new URL(callbackPath, request.url).toString();
  const service = createServiceClient();
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  if (!appId || !appSecret || !service || !isValidEncryptionKey(encryptionKey) || redirectUri !== expectedRedirect || !/^v\d{1,3}\.\d{1,2}$/.test(version)) {
    return redirectError(request, "meta_configuration");
  }

  const { data: previous } = await supabase.from("organization_integrations")
    .select("connection_status").eq("organization_id", organizationId).eq("provider", "meta").maybeSingle();
  const replacingExistingConnection = previous?.connection_status === "connected";
  let newAccessToken = "";
  let instagramProblem = "";
  let pagesProblem = "";
  try {
    const token = await exchangeMetaAuthorizationCode({ code, appId, appSecret, redirectUri }, { version });
    newAccessToken = token.accessToken;
    const identity = await getMetaIdentity(token.accessToken, { version });
    const grantedPermissions = await getMetaGrantedPermissions(token.accessToken, { version });
    if (!["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_manage_engagement", "pages_manage_metadata"].every(permission => grantedPermissions.includes(permission))) {
      if (!replacingExistingConnection) await revokeMetaPermissions(newAccessToken, { version }).catch(() => false);
      return redirectError(request, "meta_permissions");
    }
    const discovery = await discoverMetaPages(token.accessToken, { version });
    const pages = discovery.pages;
    // Co Facebook zwrócił przy wyborze stron — bez tokenów i bez nazw stron.
    console.info("Meta pages discovered", {
      source: discovery.source, count: pages.length, businesses: discovery.businessCount, businessError: discovery.businessError || null,
      pages: pages.map(page => ({ id: page.id, tasks: page.tasks, instagram: Boolean(page.instagramAccount) })),
      permissions: grantedPermissions,
    });
    pagesProblem = pages.length === 0 ? "none" : !pages.some(page => canPublishToMetaPage(page.tasks)) ? "no_publish" : "";
    if (pages.some(page => page.instagramAccount)
      && !["instagram_basic", "instagram_content_publish", "instagram_manage_comments"].every(permission => grantedPermissions.includes(permission))) {
      if (!replacingExistingConnection) await revokeMetaPermissions(newAccessToken, { version }).catch(() => false);
      return redirectError(request, "meta_permissions");
    }
    // Połączenie bez Instagrama jest poprawne, ale mówimy wprost, czego brakuje.
    instagramProblem = !grantedPermissions.includes("instagram_basic") ? "permissions"
      : !pages.some(page => page.instagramAccount) ? "not_linked" : "";
    const encrypted = encryptOAuthTokens({
      access_token: token.accessToken,
      token_type: token.tokenType,
      scope: grantedPermissions.join(" "),
      account_id: identity.id,
      pages,
    }, encryptionKey, `${organizationId}:meta`);
    const expiresAt = token.expiresIn > 0 ? new Date(Date.now() + token.expiresIn * 1000).toISOString() : null;
    const metadata = pages.map(page => metaPagePublicMetadata(page));
    const { error } = await service.rpc("store_meta_connection", {
      target_organization_id: organizationId,
      actor_user_id: user.id,
      account_name: identity.name,
      encrypted_token_bundle: encrypted,
      token_expires_at: expiresAt,
      available_pages: metadata.map(page => ({
        id: page.id, name: page.name, tasks: page.tasks,
        instagramAccountId: page.instagramAccount?.id || null,
        instagramUsername: page.instagramAccount?.username || "",
      })),
    });
    if (error) {
      console.error("Meta connection storage failed", { code: error.code });
      if (!replacingExistingConnection) await revokeMetaPermissions(newAccessToken, { version }).catch(() => false);
      return redirectError(request, "meta_storage");
    }
    // Deliver Messenger messages and Page comments to /api/webhooks/meta.
    // A failure here does not break the connection; the inbox simply stays empty.
    await Promise.all(pages.filter(page => page.accessToken).map(page =>
      subscribeMetaPageWebhooks({ pageId: page.id, pageAccessToken: page.accessToken }, { version })
        .catch(cause => { console.error("Meta page webhook subscription failed", { code: cause instanceof Error ? cause.message.slice(0, 60) : "unknown" }); return false; })));
  } catch (cause) {
    console.error("Meta connection failed", { code: cause instanceof Error ? (cause as { code?: string }).code || cause.name : "unknown", providerCode: (cause as { providerCode?: number } | null)?.providerCode ?? null });
    if (newAccessToken && !replacingExistingConnection) await revokeMetaPermissions(newAccessToken, { version }).catch(() => false);
    return redirectError(request, "meta_connection");
  }

  const response = NextResponse.redirect(new URL(`/integrations?connected=meta${instagramProblem ? `&instagram=${instagramProblem}` : ""}${pagesProblem ? `&pages=${pagesProblem}` : ""}`, request.url));
  clearCookies(response, request.nextUrl.protocol === "https:");
  return response;
}
