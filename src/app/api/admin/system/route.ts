import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("platform-budget"), monthlyBudgetUsd: z.number().min(0).max(10000000).nullable() }),
  z.object({ action: z.literal("model-pricing"), model: z.string().trim().min(1).max(120), inputCostPerMillion: z.number().min(0).max(1000000), outputCostPerMillion: z.number().min(0).max(1000000) }),
]);

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") {
    const status = actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503;
    return NextResponse.json({ error: status === 401 ? "Zaloguj się." : status === 403 ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowe ustawienie platformy AI." }, { status: 400 });
  const result = parsed.data.action === "platform-budget"
    ? await actor.service.rpc("set_system_ai_platform_budget", { actor_user_id: actor.user.id, new_monthly_budget: parsed.data.monthlyBudgetUsd })
    : await actor.service.rpc("set_system_ai_model_price", { actor_user_id: actor.user.id, target_model: parsed.data.model, new_input_price: parsed.data.inputCostPerMillion, new_output_price: parsed.data.outputCostPerMillion });
  if (result.error) {
    console.error("System AI configuration update failed", { code: result.error.code });
    return NextResponse.json({ error: result.error.message?.includes("pricing") || result.error.message?.includes("known current-month") ? result.error.message : "Nie udało się zapisać konfiguracji AI." }, { status: result.error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json({ updated: true });
}
