import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";
import { hasSameOrigin } from "@/lib/http";
import { draftAgain } from "@/lib/inbox/redraft";
import { answerGaps, loadGaps } from "@/lib/knowledge/gaps-server";
import { createServiceClient } from "@/lib/supabase/service";

export const dynamic = "force-dynamic";
const knowledgeInput = z.object({
  title: z.string().trim().min(1).max(160),
  content: z.string().trim().min(1).max(4000),
  appliesTo: z.array(z.enum(["general", "facebook", "instagram", "gmail", "other_email", "imap_email", "messenger", "instagram_dm", "facebook_comments", "instagram_comments", "calendar"])).min(1).max(10),
  appliesWhen: z.string().trim().max(500).default(""),
  validFrom: z.string().datetime({ offset: true }).optional(),
  validUntil: z.string().datetime({ offset: true }).nullable().default(null),
  /** Pytania klientów, na które to jest odpowiedź. */
  gapIds: z.array(z.string().uuid()).max(500).default([]),
  caseId: z.string().uuid().nullable().default(null),
});

export async function GET() {
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const [{ data, error }, questions] = await Promise.all([
    actor.supabase.from("organization_ai_knowledge").select("id,title,content,applies_to,applies_when,valid_from,valid_until,is_active,created_at,updated_at,archived_at")
      .eq("organization_id", actor.organizationId).order("is_active", { ascending: false }).order("updated_at", { ascending: false }).limit(200),
    loadGaps(actor.supabase, actor.organizationId, { openOnly: true }).catch(() => []),
  ]);
  if (error) return NextResponse.json({ error: "Nie udało się pobrać bazy wiedzy." }, { status: 503 });
  return NextResponse.json({ knowledge: data || [], questions }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = knowledgeInput.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź tytuł, treść i zakres zastosowania." }, { status: 400 });
  const validFrom = parsed.data.validFrom || new Date().toISOString();
  if (parsed.data.validUntil && Date.parse(parsed.data.validUntil) <= Date.parse(validFrom)) return NextResponse.json({ error: "Data końcowa musi być późniejsza niż początek ważności." }, { status: 400 });
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { data, error } = await actor.supabase.from("organization_ai_knowledge").insert({
    organization_id: actor.organizationId, title: parsed.data.title, content: parsed.data.content,
    applies_to: [...new Set(parsed.data.appliesTo)], applies_when: parsed.data.appliesWhen,
    valid_from: validFrom, valid_until: parsed.data.validUntil, created_by: actor.user.id,
  }).select("id").single();
  if (error) {
    console.error("AI knowledge insert failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się zapisać informacji." }, { status: 409 });
  }
  const answered = await answerGaps(actor.supabase, actor.organizationId, { ids: parsed.data.gapIds, caseId: parsed.data.caseId });
  // Kto o to pytał i dalej czeka, dostanie nowy szkic. Kolejka AI pracuje na serwerze, dlatego jej klient.
  const service = answered.cases.length ? createServiceClient() : null, drafts = service ? await draftAgain(service, actor.organizationId, answered.cases) : 0;
  return NextResponse.json({ id: data.id, answered: answered.closed, drafts }, { status: 201 });
}
