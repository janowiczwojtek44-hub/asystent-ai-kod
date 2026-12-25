import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { createPkceChallenge } from "@/lib/integrations/oauth-state.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess, MAILBOX_FEATURES } from "@/lib/admin/feature-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const callbackPath = "/api/integrations/gmail/callback";

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return NextResponse.redirect(new URL("/integrations?unavailable=public-mvp", request.url));
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?access=setup", request.url));
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return NextResponse.redirect(new URL("/workspace/select", request.url));
  if (membership.kind !== "single") return NextResponse.redirect(new URL("/integrations?error=workspace", request.url));
  if (!await hasCustomerFeatureAccess(supabase, user.id, membership.membership.organization_id, MAILBOX_FEATURES)) return NextResponse.redirect(new URL("/integrations?unavailable=feature", request.url));
  if (!(["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.redirect(new URL("/integrations?error=role", request.url));

  const serviceKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "";
  const redirectUri = process.env.GOOGLE_GMAIL_REDIRECT_URI?.trim();
  const expectedRedirect = new URL(callbackPath, request.url).toString();
  if (!clientId || !process.env.GOOGLE_CLIENT_SECRET?.trim() || !createServiceClient() || !serviceKey
    || /placeholder|your[_-]?key|example/i.test(serviceKey) || !isValidEncryptionKey(encryptionKey) || redirectUri !== expectedRedirect) {
    return NextResponse.redirect(new URL("/integrations?error=gmail_configuration", request.url));
  }

  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const authorizeUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizeUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    code_challenge: createPkceChallenge(verifier),
    code_challenge_method: "S256",
    state,
  }).toString();
  const response = NextResponse.redirect(authorizeUrl);
  const options = { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax" as const, path: callbackPath, maxAge: 600 };
  response.cookies.set("gmail_oauth_state", state, options);
  response.cookies.set("gmail_oauth_verifier", verifier, options);
  response.cookies.set("gmail_oauth_organization", membership.membership.organization_id, options);
  response.cookies.set("gmail_oauth_user", user.id, options);
  return response;
}
