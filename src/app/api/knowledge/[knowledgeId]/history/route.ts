import { NextRequest, NextResponse } from "next/server";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ knowledgeId: string }> };

export async function GET(_request: NextRequest, { params }: Params) {
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { knowledgeId } = await params;
  const { data, error } = await actor.supabase.from("organization_ai_knowledge_history")
    .select("id,action,before_state,after_state,actor_user_id,happened_at")
    .eq("organization_id", actor.organizationId).eq("knowledge_id", knowledgeId).order("happened_at", { ascending: false }).limit(50);
  if (error) return NextResponse.json({ error: "Nie udało się pobrać historii zmian." }, { status: 503 });
  return NextResponse.json({ history: data || [] }, { headers: { "Cache-Control": "no-store" } });
}
