import { randomBytes } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { isValidEncryptionKey } from "@/lib/integrations/token-vault.mjs";
import { createPkceChallenge } from "@/lib/integrations/oauth-state.mjs";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";

export const runtime = "nodejs";

const callbackPath = "/api/integrations/google/callback";

export async function GET(request: NextRequest) {
  if (!arePublicConnectorsEnabled()) return NextResponse.redirect(new URL("/integrations?unavailable=public-mvp", request.url));
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?access=setup", request.url));
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url));

  const membershipResult = await getSingleOrganizationMembership(supabase, user.id);
  if (membershipResult.kind === "ambiguous") return NextResponse.redirect(new URL("/workspace/select", request.url));
  if (membershipResult.kind !== "single") return NextResponse.redirect(new URL("/integrations?error=workspace", request.url));
  const membership = membershipResult.membership;
  if (!await hasCustomerFeatureAccess(supabase, user.id, membership.organization_id, "google_calendar")) return NextResponse.redirect(new URL("/integrations?unavailable=feature", request.url));
  if (membership.role !== "owner" && membership.role !== "admin") {
    return NextResponse.redirect(new URL("/integrations?error=role", request.url));
  }

  const { error: schemaError } = await supabase.from("organization_integrations").select("provider").eq("organization_id", membership.organization_id).limit(1);
  if (schemaError) return NextResponse.redirect(new URL("/integrations?error=schema", request.url));

  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  const encryptionKey = process.env.OAUTH_TOKEN_ENCRYPTION_KEY?.trim();
  const serviceKey = process.env.SUPABASE_SECRET_KEY?.trim() || process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  const configuredRedirect = process.env.GOOGLE_REDIRECT_URI?.trim();
  const expectedRedirect = new URL(callbackPath, request.url).toString();
  if (!clientId || !clientSecret || !isValidEncryptionKey(encryptionKey || "") || !serviceKey || /placeholder|your[_-]?key|example/i.test(serviceKey) || configuredRedirect !== expectedRedirect) {
    return NextResponse.redirect(new URL("/integrations?error=configuration", request.url));
  }

  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createPkceChallenge(verifier);
  const authorizeUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authorizeUrl.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: configuredRedirect,
    response_type: "code",
    scope: "openid email https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/calendar.events.freebusy",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    code_challenge: challenge,
    code_challenge_method: "S256",
    state,
  }).toString();

  const response = NextResponse.redirect(authorizeUrl);
  const cookieOptions = { httpOnly: true, secure: request.nextUrl.protocol === "https:", sameSite: "lax" as const, path: callbackPath, maxAge: 600 };
  response.cookies.set("google_oauth_state", state, cookieOptions);
  response.cookies.set("google_oauth_organization", membership.organization_id, cookieOptions);
  response.cookies.set("google_oauth_user", user.id, cookieOptions);
  response.cookies.set("google_oauth_verifier", verifier, cookieOptions);
  return response;
}
