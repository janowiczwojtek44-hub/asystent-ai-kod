import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { hasSameOrigin } from "@/lib/http";
import { packageHoldersMessage } from "@/lib/admin/package-messages.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ name: z.string().trim().min(1).max(120), features: z.array(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/)).max(32),
  price: z.string().trim().max(60).default(""), description: z.string().trim().max(600).default(""), listed: z.boolean().default(true), sortOrder: z.number().int().min(0).max(999).default(0),
  aiBudgetUsd: z.number().min(0).max(100).optional(), aiAnswers: z.number().int().min(0).max(100000).optional() });
type Actor = Extract<Awaited<ReturnType<typeof getSystemAdminActor>>, { status: "authorized" }>;
async function saveOffer(actor: Actor, packageId: string, value: z.infer<typeof schema>) {
  const { error } = await actor.service.rpc("set_system_admin_package_offer", { actor_user_id: actor.user.id, target_package_id: packageId, new_price_label: value.price, new_description: value.description, new_listed: value.listed, new_sort_order: value.sortOrder });
  if (error) console.error("System admin package offer save failed", { code: error.code });
  if (error || value.aiBudgetUsd === undefined || value.aiAnswers === undefined) return !error;
  // Pakiet bez pisania przez AI nie ma też budżetu, więc na stronie Plany nie obiecuje odpowiedzi.
  const writes = value.features.includes("ai_generation");
  const saved = await actor.service.rpc("set_system_admin_package_ai", { actor_user_id: actor.user.id, target_package_id: packageId, new_budget_usd: writes ? value.aiBudgetUsd : 0, new_answers: writes ? value.aiAnswers : 0 });
  if (saved.error) console.error("System admin package AI save failed", { code: saved.error.code });
  return !saved.error;
}
const denied = (status: string) => NextResponse.json({ error: status === "unauthenticated" ? "Zaloguj się." : status === "forbidden" ? "Brak uprawnień administratora systemu." : "Panel administracyjny jest niedostępny." }, { status: status === "unauthenticated" ? 401 : status === "forbidden" ? 403 : 503 });

export async function GET() {
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const { data, error } = await actor.service.rpc("get_system_admin_control_data", { actor_user_id: actor.user.id });
  if (error || !data) return NextResponse.json({ error: "Nie udało się pobrać pakietów." }, { status: 503 });
  const { data: offers } = await actor.service.rpc("get_system_admin_package_offers", { actor_user_id: actor.user.id });
  const offerMap = (offers || {}) as Record<string, { price: string; description: string; listed: boolean; sortOrder: number; aiBudgetUsd: number; aiAnswers: number; trial: boolean }>;
  return NextResponse.json({ packages: (data.packages || []).map((item: { id: string; key: string; name: string; features: string[]; active: boolean }) => ({ id: item.id, key: item.key, name: item.name, features: item.features, active: item.active,
    price: offerMap[item.id]?.price || "", description: offerMap[item.id]?.description || "", listed: offerMap[item.id]?.listed ?? true, sortOrder: offerMap[item.id]?.sortOrder ?? 0,
    aiBudgetUsd: offerMap[item.id]?.aiBudgetUsd ?? 0, aiAnswers: offerMap[item.id]?.aiAnswers ?? 0, trial: offerMap[item.id]?.trial === true })), features: (data.features || []).map((item: { key: string; enabled: boolean; description: string }) => ({ key: item.key, enabled: item.enabled, description: item.description })) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Podaj nazwę pakietu i wybierz funkcje." }, { status: 400 });
  const base = parsed.data.name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "pakiet";
  const packageKey = `${base}-${crypto.randomUUID().slice(0, 8)}`;
  const { data, error } = await actor.service.rpc("create_system_admin_package", { actor_user_id: actor.user.id, package_key: packageKey, package_name: parsed.data.name, feature_keys: parsed.data.features, daily_requests: null, monthly_requests: null, daily_tokens: null, monthly_tokens: null, monthly_cost: null });
  if (error) { console.error("System admin package create failed", { code: error.code }); return NextResponse.json({ error: "Nie udało się utworzyć pakietu. Sprawdź, czy wybrane funkcje są aktywne." }, { status: error.code === "42501" ? 403 : 409 }); }
  if (typeof data === "string" && !await saveOffer(actor, data, parsed.data)) return NextResponse.json({ error: "Pakiet utworzono, ale bez ceny, opisu albo budżetu AI. Otwórz go i zapisz jeszcze raz." }, { status: 409 });
  return NextResponse.json({ packageId: data }, { status: 201 });
}

export async function PUT(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const parsed = z.object({ packageId: z.string().uuid(), ...schema.shape }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Sprawdź nazwę pakietu i wybrane funkcje." }, { status: 400 });
  const { error } = await actor.service.rpc("update_system_admin_package", { actor_user_id: actor.user.id, target_package_id: parsed.data.packageId, package_name: parsed.data.name, feature_keys: parsed.data.features });
  if (error) { console.error("System admin package update failed", { code: error.code }); return NextResponse.json({ error: error.code === "P0002" ? "Nie znaleziono pakietu." : "Nie udało się zapisać pakietu." }, { status: error.code === "42501" ? 403 : 409 }); }
  if (!await saveOffer(actor, parsed.data.packageId, parsed.data)) return NextResponse.json({ error: "Zapisano zakładki, ale nie cenę, opis ani budżet AI. Spróbuj ponownie." }, { status: 409 });
  return NextResponse.json({ updated: true });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return denied(actor.status);
  const parsed = z.object({ packageId: z.string().uuid() }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowy pakiet." }, { status: 400 });
  const { error } = await actor.service.rpc("delete_system_admin_package", { actor_user_id: actor.user.id, target_package_id: parsed.data.packageId });
  if (error) {
    console.error("System admin package delete failed", { code: error.code });
    const message = error.code === "55000" ? packageHoldersMessage(error.details)
      : error.code === "55006" ? "Za ten pakiet były płatności, więc zostaje w historii. Ukryj go, wyłączając „Pokazuj na stronie Plany”."
      : error.code === "P0002" ? "Nie znaleziono pakietu." : "Nie udało się usunąć pakietu.";
    return NextResponse.json({ error: message }, { status: error.code === "42501" ? 403 : 409 });
  }
  return NextResponse.json({ deleted: true });
}
