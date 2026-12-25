import { NextRequest, NextResponse } from "next/server";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { createServiceClient } from "@/lib/supabase/service";
import { decryptAiProviderKey, encryptAiProviderKey, getActiveAiProviderKeyId } from "@/lib/ai/provider-vault.mjs";
import { hasSameOrigin } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const actor = await getSystemAdminActor();
  if (actor.status !== "authorized") return NextResponse.json({ error: actor.status === "unauthenticated" ? "Zaloguj się." : actor.status === "forbidden" ? "Brak uprawnień." : "Panel administracyjny niedostępny." }, { status: actor.status === "unauthenticated" ? 401 : actor.status === "forbidden" ? 403 : 503 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Brak konfiguracji serwerowej." }, { status: 503 });
  let activeId: string;
  try { activeId = getActiveAiProviderKeyId(); } catch { return NextResponse.json({ error: "Brak poprawnego klucza szyfrującego aktywnego dla rotacji." }, { status: 503 }); }
  const { data: rows, error, count } = await service.from("organization_ai_providers").select("organization_id,provider,encrypted_api_key,model", { count: "exact" }).limit(1000);
  if (error || !rows) return NextResponse.json({ error: "Nie udało się odczytać szyfrowanych ustawień." }, { status: 503 });
  if ((count ?? 0) > rows.length) return NextResponse.json({ error: "Liczba konfiguracji przekracza limit jednej operacji rotacji; skontaktuj się z administratorem." }, { status: 409 });
  let rotated = 0;
  for (const row of rows) {
    try {
      const context = `ai-provider:${row.organization_id}:${row.provider}`;
      const plaintext = decryptAiProviderKey(row.encrypted_api_key, context);
      if (row.encrypted_api_key.startsWith(`aiv1.${activeId}.`)) continue;
      const encrypted = encryptAiProviderKey(plaintext, context);
      const { error: updateError } = await service.from("organization_ai_providers").update({ encrypted_api_key: encrypted, updated_at: new Date().toISOString() }).eq("organization_id", row.organization_id).eq("provider", row.provider);
      if (updateError) throw new Error("update failed");
      const { error: auditError } = await service.from("ai_provider_audit").insert({ organization_id: row.organization_id, actor_user_id: actor.user.id, provider: row.provider, action: "key_changed", model: row.model, error_code: "encryption_key_rotated" });
      if (auditError) throw new Error("audit failed");
      rotated++;
    } catch {
      console.error("AI provider key rotation stopped; ciphertext was not logged", { organizationId: row.organization_id });
      return NextResponse.json({ error: "Rotacja zatrzymała się na konfiguracji organizacji. Zachowaj dotychczasowy zestaw kluczy szyfrujących i sprawdź log administratora." }, { status: 409 });
    }
  }
  return NextResponse.json({ rotated, activeKeyId: activeId }, { headers: { "Cache-Control": "no-store" } });
}
