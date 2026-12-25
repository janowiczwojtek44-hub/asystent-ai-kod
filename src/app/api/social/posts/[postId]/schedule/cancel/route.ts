import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const { postId: rawId } = await params;
  const checkedId = z.string().uuid().safeParse(rawId);
  if (!checkedId.success) return NextResponse.json({ error: "Nieprawidłowy identyfikator posta." }, { status: 400 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 });
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return NextResponse.json({ error: "Wybierz aktywną firmę." }, { status: membership.kind === "ambiguous" ? 409 : 403 });
  if (!( ["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.json({ error: "Planowaniem zarządza właściciel lub administrator firmy." }, { status: 403 });
  const { error } = await supabase.rpc("cancel_scheduled_social_post", {
    target_organization_id: membership.membership.organization_id, target_post_id: checkedId.data,
  });
  if (error) {
    console.error("Cancelling social schedule failed", { code: error.code });
    return NextResponse.json({ error: "Nie można anulować tego terminu. Zadanie mogło już rozpocząć publikację." }, { status: error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json({ cancelled: true });
}
