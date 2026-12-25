import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_ORGANIZATION_COOKIE } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";

const schema = z.string().uuid();

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.redirect(new URL("/?access=setup", request.url), 303);
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/", request.url), 303);

  const form = await request.formData();
  const parsed = schema.safeParse(form.get("organization_id"));
  if (!parsed.success) return NextResponse.redirect(new URL("/?access=organization-required", request.url), 303);
  const { data: membership, error } = await supabase.from("organization_members")
    .select("organization_id")
    .eq("organization_id", parsed.data)
    .eq("user_id", user.id)
    .maybeSingle();
  if (error || !membership) return NextResponse.json({ error: "To konto nie należy do wybranej firmy." }, { status: 403 });

  const response = NextResponse.redirect(new URL("/", request.url), 303);
  response.cookies.set(ACTIVE_ORGANIZATION_COOKIE, membership.organization_id, {
    httpOnly: true,
    secure: request.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 30 * 24 * 60 * 60,
  });
  return response;
}
