import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSingleOrganizationMembership } from "@/lib/supabase/organization";
import { hasSameOrigin } from "@/lib/http";
import { firstIssue } from "@/lib/validation";

const saveSchema = z.object({
  body: z.string().trim().min(1).max(10000),
  platform: z.enum(["instagram", "facebook"]),
  source: z.enum(["manual", "ai_generation", "ai_revision"]).default("manual"),
  instruction: z.string().trim().max(1000).optional(),
  mediaIds: z.array(z.string().uuid()).max(10).default([]),
});
const statusSchema = z.object({ status: z.enum(["approved", "rejected", "draft"]) });

async function getContext() {
  const supabase = await createClient();
  if (!supabase) return { response: NextResponse.json({ error: "Supabase nie jest skonfigurowany." }, { status: 503 }) };
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { response: NextResponse.json({ error: "Zaloguj się." }, { status: 401 }) };
  const membership = await getSingleOrganizationMembership(supabase, user.id);
  if (membership.kind !== "single") return { response: NextResponse.json({ error: membership.kind === "ambiguous" ? "Wybierz aktywną firmę." : "Nie udało się ustalić firmy." }, { status: membership.kind === "ambiguous" ? 409 : 403 }) };
  return { supabase, user, organizationId: membership.membership.organization_id };
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  const { postId } = await params;
  const context = await getContext();
  if ("response" in context) return context.response;
  const { data, error } = await context.supabase.from("social_post_versions")
    .select("id, body, platform, source, instruction, created_at")
    .eq("organization_id", context.organizationId).eq("post_id", postId)
    .order("created_at", { ascending: false }).limit(50);
  if (error) return NextResponse.json({ error: "Nie udało się odczytać historii posta." }, { status: 503 });
  const { data: links, error: mediaError } = await context.supabase.from("social_post_media")
    .select("asset_id,position")
    .eq("organization_id", context.organizationId).eq("post_id", postId).order("position");
  if (mediaError) return NextResponse.json({ error: "Nie udało się odczytać mediów posta." }, { status: 503 });
  const assetIds = (links || []).map(link => link.asset_id);
  const { data: assets, error: assetError } = assetIds.length
    ? await context.supabase.from("social_media_assets").select("id,asset_name,mime_type").eq("organization_id", context.organizationId).in("id", assetIds)
    : { data: [], error: null };
  if (assetError) return NextResponse.json({ error: "Nie udało się odczytać mediów posta." }, { status: 503 });
  const assetById = new Map((assets || []).map(asset => [asset.id, asset]));
  const media = (links || []).flatMap(link => {
    const asset = assetById.get(link.asset_id);
    return asset ? [asset] : [];
  });
  return NextResponse.json({ versions: data || [], media });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = saveSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: firstIssue(parsed.error, "Sprawdź treść posta.") }, { status: 400 });
  const { postId } = await params;
  const context = await getContext();
  if ("response" in context) return context.response;
  const { error } = await context.supabase.rpc("save_social_post", {
    target_organization_id: context.organizationId,
    target_post_id: postId,
    post_body: parsed.data.body,
    target_platform: parsed.data.platform,
    version_source: parsed.data.source,
    revision_instruction: parsed.data.instruction || null,
  });
  if (error) {
    console.error("Social post save failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się zapisać posta. Może nie być już szkicem." }, { status: 409 });
  }
  const { error: mediaError } = await context.supabase.rpc("set_social_post_media", {
    target_organization_id: context.organizationId,
    target_post_id: postId,
    target_asset_ids: parsed.data.mediaIds,
  });
  if (mediaError) console.error("Social post media assignment failed", { code: mediaError.code });
  return NextResponse.json({ saved: true, mediaSaved: !mediaError });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = statusSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowa zmiana stanu posta." }, { status: 400 });
  const { postId } = await params;
  const context = await getContext();
  if ("response" in context) return context.response;
  const { error } = await context.supabase.rpc("set_social_post_status", {
    target_organization_id: context.organizationId,
    target_post_id: postId,
    next_status: parsed.data.status,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : 409;
    return NextResponse.json({ error: status === 403 ? "Zatwierdzanie lub odrzucanie wymaga roli właściciela albo administratora." : "Nie udało się zmienić statusu posta." }, { status });
  }
  return NextResponse.json({ status: parsed.data.status });
}
