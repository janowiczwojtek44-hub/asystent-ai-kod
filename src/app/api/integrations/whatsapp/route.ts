import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { getWhatsAppPhoneNumber, subscribeWhatsAppWebhooks, MetaGraphError } from "@/lib/integrations/meta-graph.mjs";
import { graphVersion, sealWhatsAppConfig } from "@/lib/integrations/whatsapp-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  phoneNumberId: z.string().trim().regex(/^[0-9]{5,40}$/),
  wabaId: z.string().trim().regex(/^[0-9]{5,40}$/),
  accessToken: z.string().trim().min(20).max(4096),
  // Meta nalicza opłaty powyżej 1000 odpowiedzi miesięcznie — klient musi to zaakceptować.
  acknowledgeMetaCharges: z.literal(true),
});

/** Connects a WhatsApp Business number after verifying it with the WhatsApp Cloud API. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Podaj identyfikator numeru, identyfikator konta WhatsApp Business, token dostępu i zaakceptuj informację o opłatach Meta." }, { status: 400 });
  const { phoneNumberId, wabaId, accessToken } = parsed.data;
  let details;
  try {
    details = await getWhatsAppPhoneNumber({ phoneNumberId, accessToken }, { version: graphVersion() });
    await subscribeWhatsAppWebhooks({ wabaId, accessToken }, { version: graphVersion() });
  } catch (error) {
    const code = error instanceof MetaGraphError ? error.code : "";
    const message = code === "reauthorization_required" ? "Meta odrzuciła token. Wygeneruj stały token użytkownika systemowego i spróbuj ponownie."
      : code === "permission_denied" ? "Token nie ma uprawnień whatsapp_business_messaging i whatsapp_business_management do tego numeru."
      : "Meta nie potwierdziła numeru. Sprawdź identyfikatory numeru i konta WhatsApp Business.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa integracji jest niedostępna." }, { status: 503 });
  const { data: taken } = await service.from("organization_whatsapp_numbers").select("organization_id").eq("phone_number_id", phoneNumberId).maybeSingle();
  if (taken && taken.organization_id !== context.actor.organizationId) return NextResponse.json({ error: "Ten numer jest już połączony z inną firmą." }, { status: 409 });
  let sealed: string;
  try { sealed = sealWhatsAppConfig(context.actor.organizationId, { phoneNumberId, wabaId, accessToken, displayPhoneNumber: details.displayPhoneNumber }); }
  catch { return NextResponse.json({ error: "Serwer nie ma skonfigurowanego sejfu tokenów (OAUTH_TOKEN_ENCRYPTION_KEY)." }, { status: 503 }); }
  const { error } = await service.rpc("store_inbox_provider_connection", {
    target_organization_id: context.actor.organizationId, actor_user_id: context.actor.userId, target_provider: "whatsapp",
    account_name: details.verifiedName || "WhatsApp Business", account_email: "", encrypted_token_bundle: sealed, token_expires_at: null,
  });
  if (error) return NextResponse.json({ error: "Nie udało się zapisać połączenia." }, { status: 503 });
  const { error: numberError } = await service.from("organization_whatsapp_numbers").upsert({
    organization_id: context.actor.organizationId, phone_number_id: phoneNumberId, waba_id: wabaId,
    display_phone_number: details.displayPhoneNumber, verified_name: details.verifiedName, connected_at: new Date().toISOString(),
  }, { onConflict: "organization_id" });
  if (numberError) return NextResponse.json({ error: "Nie udało się zapisać numeru WhatsApp." }, { status: 503 });
  return NextResponse.json({ connected: true, number: details.displayPhoneNumber, name: details.verifiedName });
}

export async function DELETE(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa integracji jest niedostępna." }, { status: 503 });
  const { error } = await service.rpc("disconnect_whatsapp", { target_organization_id: context.actor.organizationId, actor_user_id: context.actor.userId });
  if (error) return NextResponse.json({ error: "Nie udało się odłączyć WhatsAppa." }, { status: 503 });
  return NextResponse.json({ disconnected: true });
}
