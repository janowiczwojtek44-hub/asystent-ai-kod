import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAiKnowledgeActor } from "@/lib/ai/knowledge-actor";
import { hasSameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";
const schema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500), status: z.enum(["open", "dismissed"]) });

/** „Pomiń” przy pytaniu klienta i cofnięcie. Odpowiedź dodana do wiedzy zamyka pytanie sama. */
export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowe pytanie." }, { status: 400 });
  const actor = await getAiKnowledgeActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { ids, status } = parsed.data;
  const { data, error } = await actor.supabase.from("knowledge_gaps").update({ status, closed_at: status === "open" ? null : new Date().toISOString() })
    .eq("organization_id", actor.organizationId).in("id", ids).select("id");
  if (error) {
    console.error("Knowledge gap update failed", { code: error.code });
    return NextResponse.json({ error: "Nie udało się zapisać zmiany. Spróbuj ponownie za chwilę." }, { status: 503 });
  }
  if (!data?.length) return NextResponse.json({ error: "Nie znaleziono tego pytania." }, { status: 404 });
  return NextResponse.json({ updated: data.length });
}
