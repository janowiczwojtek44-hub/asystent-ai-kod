import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";
import { hasSameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ knowledgeId: string }> };
const schema = z.object({
  title: z.string().trim().min(1).max(160), content: z.string().trim().min(1).max(4000),
  appliesTo: z.array(z.enum(["general", "facebook", "instagram", "gmail", "other_email", "imap_email", "messenger", "instagram_dm", "facebook_comments", "instagram_comments", "calendar"])).min(1).max(10),
  appliesWhen: z.string().trim().max(500).default(""),
  validFrom: z.string().datetime({ offset: true }), validUntil: z.string().datetime({ offset: true }).nullable(),
  isActive: z.boolean(),
});

export async function PATCH(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź tytuł, treść i zakres zastosowania." }, { status: 400 });
  if (parsed.data.validUntil && Date.parse(parsed.data.validUntil) <= Date.parse(parsed.data.validFrom)) return NextResponse.json({ error: "Data końcowa musi być późniejsza niż początek ważności." }, { status: 400 });
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { knowledgeId } = await params;
  const { data, error } = await actor.supabase.from("organization_ai_knowledge").update({
    title: parsed.data.title, content: parsed.data.content, applies_to: [...new Set(parsed.data.appliesTo)],
    applies_when: parsed.data.appliesWhen, valid_from: parsed.data.validFrom, valid_until: parsed.data.validUntil,
    is_active: parsed.data.isActive, archived_at: parsed.data.isActive ? null : new Date().toISOString(),
    updated_by: actor.user.id, updated_at: new Date().toISOString(),
  }).eq("organization_id", actor.organizationId).eq("id", knowledgeId).select("id").maybeSingle();
  if (error) {
    console.error("AI knowledge update failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się zaktualizować informacji." }, { status: 409 });
  }
  if (!data) return NextResponse.json({ error: "Nie znaleziono informacji w bieżącej organizacji." }, { status: 404 });
  return NextResponse.json({ updated: true });
}
