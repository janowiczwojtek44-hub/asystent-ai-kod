import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { createServiceClient } from "@/lib/supabase/service";
import { disconnectGoogleGmail } from "@/lib/integrations/gmail-server";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.redirect(new URL("/integrations?error=gmail_disconnect", request.url), 303);
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/integrations?error=gmail_disconnect", request.url), 303);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url), 303);
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single" || !(["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.redirect(new URL("/integrations?error=role", request.url), 303);
  const service = createServiceClient();
  if (!service) return NextResponse.redirect(new URL("/integrations?error=gmail_configuration", request.url), 303);
  const { ok, revocationPending } = await disconnectGoogleGmail(service, membership.membership.organization_id, user.id);
  if (!ok) return NextResponse.redirect(new URL("/integrations?error=gmail_disconnect", request.url), 303);
  return NextResponse.redirect(new URL(revocationPending ? "/integrations?disconnected=google_gmail&revocation=pending" : "/integrations?disconnected=google_gmail", request.url), 303);
}
