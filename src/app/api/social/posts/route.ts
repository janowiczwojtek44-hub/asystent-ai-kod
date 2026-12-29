import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { firstIssue } from "@/lib/validation";

const createSchema = z.object({
  body: z.string().trim().min(1).max(10000),
  platform: z.enum(["instagram", "facebook"]).optional(),
  platforms: z.array(z.enum(["instagram", "facebook"])).min(1).max(2).optional(),
  source: z.enum(["manual", "scheduled_ai", "ai_generation", "ai_revision"]).default("manual"),
  mediaIds: z.array(z.string().uuid()).max(10).default([]),
}).refine(value => (value.platforms?.length || 0) > 0 || Boolean(value.platform), { message: "Wybierz platformę." })
  .refine(value => !value.platforms || new Set(value.platforms).size === value.platforms.length, { message: "Platformy nie mogą się powtarzać." });

async function getContext() {
  const supabase = await createClient();
  if (!supabase) return { response: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Zaloguj się." }, { status: 401 }) };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return { response: NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić firmy." }, { status: membership.kind === "ambiguous" ? 409 : 403 }) };
  return { supabase, user, organizationId: membership.membership.organization_id };
}

export async function GET() {
  const context = await getContext();
  if ("response" in context) return context.response;
  const list = () => context.supabase.from("social_posts").select("id, body, platform, status, scheduled_at, created_at, updated_at")
    .eq("organization_id", context.organizationId).in("platform", ["facebook", "instagram"]).order("updated_at", { ascending: false });
  // Odrzucone są osobno: znikają z listy postów i nie zabierają na niej miejsca.
  const [{ data, error }, { data: rejected }] = await Promise.all([list().neq("status", "rejected").limit(100), list().eq("status", "rejected").limit(20)]);
  if (error) {
    console.error("Social posts read failed", { code: error.code });
    return NextResponse.json({ error: "Nie można odczytać postów. Odśwież stronę za chwilę." }, { status: 503 });
  }
  return NextResponse.json({ posts: data || [], rejected: rejected || [] });
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź treść posta.") }, { status: 400 });
  const context = await getContext();
  if ("response" in context) return context.response;
  const platforms = parsed.data.platforms || [parsed.data.platform!];
  const { data, error } = await context.supabase.rpc("create_social_posts_for_platforms", {
    target_organization_id: context.organizationId,
    post_body: parsed.data.body,
    target_platforms: platforms,
    post_source: parsed.data.source,
  });
  if (error || !Array.isArray(data) || data.length !== platforms.length) {
    console.error("Social post creation failed", { code: error?.code });
    return NextResponse.json({ error: "Nie udało się zapisać szkicu. Spróbuj ponownie za chwilę." }, { status: 503 });
  }
  const mediaResults = await Promise.all((data as string[]).map(postId => context.supabase.rpc("set_social_post_media", {
    target_organization_id: context.organizationId, target_post_id: postId, target_asset_ids: parsed.data.mediaIds,
  })));
  const mediaSaved = mediaResults.every(result => !result.error);
  if (!mediaSaved) console.error("Social post media assignment failed", { codes: mediaResults.filter(result => result.error).map(result => result.error?.code) });
  return NextResponse.json({ ids: data, mediaSaved }, { status: 201 });
}
