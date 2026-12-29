import { NextRequest, NextResponse } from "next/server";
import { arePublicConnectorsEnabled } from "@/lib/release/public-mvp.mjs";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const idSchema = z.string().uuid();
const scheduleSchema = z.object({
  scheduledAt: z.string().datetime({ offset: true }),
  idempotencyKey: z.string().uuid(),
});

export async function POST(request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  if (!arePublicConnectorsEnabled()) return NextResponse.json({ error: "public_mvp_unavailable" }, { status: 503 });
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const { postId: rawId } = await params;
  const postId = idSchema.safeParse(rawId);
  if (!postId.success) return NextResponse.json({ error: "Nieprawidłowy identyfikator posta." }, { status: 400 });
  const body = scheduleSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return NextResponse.json({ error: "Wybierz prawidłową datę publikacji." }, { status: 400 });
  const supabase = await createClient();
  if (!supabase) return NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 });
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Zaloguj się ponownie." }, { status: 401 });
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return NextResponse.json({ error: "Wybierz aktywną firmę." }, { status: membership.kind === "ambiguous" ? 409 : 403 });
  if (!( ["owner", "admin"] as string[]).includes(membership.membership.role)) return NextResponse.json({ error: "Planowaniem zarządza właściciel lub administrator firmy." }, { status: 403 });
  if (!await hasCustomerFeatureAccess(supabase, user.id, membership.membership.organization_id, "social_publish")) return NextResponse.json({ error: "Moduł publikowania jest niedostępny dla tej organizacji." }, { status: 403 });
  const { data: post, error: postError } = await supabase.from("social_posts").select("platform,status")
    .eq("organization_id", membership.membership.organization_id).eq("id", postId.data).maybeSingle();
  if (postError || !post) return NextResponse.json({ error: "Nie znaleziono posta w tej firmie." }, { status: 404 });
  if (post.platform !== "facebook" && post.platform !== "instagram") return NextResponse.json({ error: "Harmonogram Meta obsługuje obecnie Facebook i Instagram." }, { status: 400 });
  const { data: jobId, error } = await supabase.rpc("enqueue_social_publication", {
    target_organization_id: membership.membership.organization_id,
    target_post_id: postId.data,
    publish_at: body.data.scheduledAt,
    request_idempotency_key: body.data.idempotencyKey,
  });
  if (error || typeof jobId !== "string") {
    console.error("Scheduling social post failed", { code: error?.code });
    const status = error?.code === "42501" ? 403 : error?.code === "23505" ? 409 : 400;
    // Najczęstszy powód: firma publikuje ręcznie. Mówimy wprost, co włączyć.
    const manual = error?.message?.includes("manual mode");
    return NextResponse.json({ error: manual ? "Planowanie jest wyłączone. W zakładce Ustawienia wybierz tryb „Zatwierdzam i planuję”." : "Nie udało się zaplanować posta. Sprawdź, czy jest zatwierdzony i czy termin jest w przyszłości." }, { status });
  }
  return NextResponse.json({ scheduled: true, jobId, scheduledAt: body.data.scheduledAt });
}
