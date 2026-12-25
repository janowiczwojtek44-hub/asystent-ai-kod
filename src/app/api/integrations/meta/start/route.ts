import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess, META_FEATURES } from "@/lib/admin/feature-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const callbackPath = "/api/integrations/meta/callback";
// Każde uprawnienie ma użycie w aplikacji: lista stron, publikowanie, komentarze, Messenger, webhooki,
// Instagram. business_management pozwala znaleźć strony z portfolio firmowego (me/businesses →
// owned_pages / client_pages), gdy me/accounts jest puste. W trybie deweloperskim działa dla ról aplikacji.
const scopes = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "pages_manage_engagement", "pages_manage_metadata", "pages_messaging", "business_management", "instagram_basic", "instagram_content_publish", "instagram_manage_comments", "instagram_manage_messages"];

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return NextResponse.redirect(new URL("/integrations?unavailable=public-mvp", request.url));
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?access=setup", request.url));
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return NextResponse.redirect(new URL("/workspace/select", request.url));
  if (membership.kind !== "single") return NextResponse.redirect(new URL("/integrations?error=workspace", request.url));
  if (!await hasCustomerFeatureAccess(supabase, user.id, membership.membership.organization_id, META_FEATURES)) return NextResponse.redirect(new URL("/integrations?unavailable=feature", request.url));
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.redirect(new URL("/integrations?error=role", request.url));

  const { error: schemaError } = await supabase.from("organization_meta_pages").select("page_id").eq("organization_id", membership.membership.organization_id).limit(1);
  if (schemaError) return NextResponse.redirect(new URL("/integrations?error=meta_schema", request.url));
  const appId = process.env.META_APP_ID?.trim();
  const appSecret = process.env.META_APP_SECRET?.trim();
  const serviceKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const redirectUri = process.env.META_REDIRECT_URI?.trim();
  const expectedRedirect = new URL(callbackPath, request.url).toString();
  const version = process.env.META_GRAPH_API_VERSION?.trim() || "v27.0";
  if (!appId || !appSecret || !createServiceClient() || !serviceKey
    || /placeholder|your[_-]?key|example/i.test(serviceKey)
    || !isValidEncryptionKey(encryptionKey) || redirectUri !== expectedRedirect
    || !/^v\d{1,3}\.\d{1,2}$/.test(version)) {
    return NextResponse.redirect(new URL("/integrations?error=meta_configuration", request.url));
  }

  const state = randomBytes(32).toString("base64url");
  const authorizeUrl = new URL(`https://www.facebook.com/${version}/dialog/oauth`);
  // Business-type Meta apps use Facebook Login for Business: a configuration ID
  // (holding the same permissions) replaces the scope list when it is set.
  // Wtedy business_management trzeba dodać w tej konfiguracji w panelu Meta — lista wyżej jest pomijana.
  // auth_type=rerequest pokazuje okno uprawnień ponownie, także dla wcześniej odrzuconych.
  const loginConfigId = process.env.META_LOGIN_CONFIG_ID?.trim() || "";
  authorizeUrl.search = new URLSearchParams({
    client_id: appId,
    redirect_uri: redirectUri,
    response_type: "code",
    state,
    ...(/^\d{5,30}$/.test(loginConfigId) ? { config_id: loginConfigId, override_default_response_type: "true" } : { scope: scopes.join(",") }),
    auth_type: "rerequest",
  }).toString();

  const response = NextResponse.redirect(authorizeUrl);
  const cookieOptions = { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax" as const, path: callbackPath, maxAge: 600 };
  response.cookies.set("meta_oauth_state", state, cookieOptions);
  response.cookies.set("meta_oauth_organization", membership.membership.organization_id, cookieOptions);
  response.cookies.set("meta_oauth_user", user.id, cookieOptions);
  return response;
}
