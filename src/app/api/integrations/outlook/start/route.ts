import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { createPkceChallenge } from "@/lib/integrations/oauth-state.mjs";
import { isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const callbackPath = "/api/integrations/outlook/callback";

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return NextResponse.redirect(new URL("/integrations?unavailable=public-mvp", request.url));
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?access=setup", request.url));
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind === "ambiguous") return NextResponse.redirect(new URL("/workspace/select", request.url));
  if (membership.kind !== "single" || !(membership.membership.role === "owner" || membership.membership.role === "admin")) return NextResponse.redirect(new URL("/integrations?error=outlook_workspace", request.url));
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim() || "";
  const redirectUri = process.env.MICROSOFT_OUTLOOK_REDIRECT_URI?.trim() || "";
  const expectedRedirect = new URL(callbackPath, request.url).toString();
  if (!clientId || !process.env.MICROSOFT_CLIENT_SECRET?.trim() || redirectUri !== expectedRedirect || !createServiceClient()
    || !isValidEncryptionKey(process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim() || "")) return NextResponse.redirect(new URL("/integrations?error=outlook_configuration", request.url));
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const authorize = new URL("https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
  authorize.search = new URLSearchParams({ client_id: clientId, response_type: "code", redirect_uri: redirectUri,
    response_mode: "query", scope: "openid profile email offline_access User.Read Mail.ReadWrite Mail.Send",
    state, code_challenge: createPkceChallenge(verifier), code_challenge_method: "S256" }).toString();
  const response = NextResponse.redirect(authorize);
  const options = { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax" as const, path: callbackPath, maxAge: 600 };
  response.cookies.set("outlook_oauth_state", state, options);
  response.cookies.set("outlook_oauth_verifier", verifier, options);
  response.cookies.set("outlook_oauth_organization", membership.membership.organization_id, options);
  response.cookies.set("outlook_oauth_user", user.id, options);
  return response;
}
