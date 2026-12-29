import { NextResponse } from "next/server";
import { getVisitsActor } from "@/lib/booking/server";
import type { DepositEffect } from "@/lib/booking/deposit-effect.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Czy zaliczka zmniejsza nieobecności w tej branży. Zgody firm i minimum 5 firm pilnuje baza; `effect: null` = jeszcze nie wolno nic pokazać. */
export async function GET() {
  const actor = await getVisitsActor();
  if (!actor.ok) return NextResponse.json({ error: actor.message }, { status: actor.status });
  const { data, error } = await actor.supabase.rpc("deposit_effect", { target_organization_id: actor.organizationId });
  if (error) {
    console.error("Deposit effect unavailable", { code: error.code || "network" });
    return NextResponse.json({ error: "Nie udało się pobrać wyniku. Spróbuj ponownie." }, { status: 503 });
  }
  return NextResponse.json({ effect: ((data || []) as DepositEffect[])[0] || null }, { headers: { "Cache-Control": "private, no-store" } });
}
