import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";

const schema = z.object({ communication_style: z.string().trim().max(2000) });

function redirectTo(request: NextRequest, status: string) {
  return NextResponse.redirect(new URL(`/style?save=${status}`, request.url), 303);
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?setup=supabase", request.url), 303);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url), 303);

  const parsed = schema.safeParse(Object.fromEntries(await request.formData()));
  if (!parsed.success) return redirectTo(request, "invalid");
  const membershipResult = await getSingleOrganizationMembership(supabase, user.id);
  if (membershipResult.kind !== "single") return NextResponse.redirect(new URL("/", request.url), 303);
  const organizationId = membershipResult.membership.organization_id;
  const { data: membership, error: membershipError } = await supabase.from("organization_members")
    .select("role")
    .eq("organization_id", organizationId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (membershipError || !membership || !["owner", "admin"].includes(membership.role)) {
    return NextResponse.redirect(new URL("/?access=denied", request.url), 303);
  }

  const { data, error } = await supabase.from("business_profiles")
    .update({ communication_style: parsed.data.communication_style, updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .select("organization_id")
    .maybeSingle();
  if (error || !data) {
    console.error("Communication style save failed", { code: error?.code });
    return redirectTo(request, "error");
  }
  return redirectTo(request, "ok");
}
