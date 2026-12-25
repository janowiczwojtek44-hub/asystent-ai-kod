import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { verifyWebhookChallenge, verifyWebhookSignature } from "@/lib/integrations/webhook-security.mjs";
import { normalizeWhatsAppWebhook, type WhatsAppIncoming } from "@/lib/integrations/meta-graph.mjs";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { cleanText } from "@/lib/inbox/mail-text.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 1_000_000;
type Incoming = { providerId: string; channel: string; messageId: string; threadId: string; sender: string; body: string; subject: string; timestamp?: number };
type WebhookObject = "page" | "instagram";

function normalize(payload: Record<string, unknown>): Incoming[] {
  const output: Incoming[] = [];
  for (const rawEntry of Array.isArray(payload.entry) ? payload.entry : []) {
    if (!rawEntry || typeof rawEntry !== "object") continue;
    const entry = rawEntry as Record<string, unknown>;
    const entryId = typeof entry.id === "string" ? entry.id : "";
    if (!/^\d{1,40}$/.test(entryId)) continue;
    for (const rawEvent of Array.isArray(entry.messaging) ? entry.messaging : []) {
      if (!rawEvent || typeof rawEvent !== "object") continue;
      const event = rawEvent as Record<string, unknown>;
      const message = event.message as Record<string, unknown> | undefined;
      const sender = event.sender as Record<string, unknown> | undefined;
      const recipient = event.recipient as Record<string, unknown> | undefined;
      if (!message || message.is_echo === true || typeof message.mid !== "string" || typeof sender?.id !== "string" || typeof recipient?.id !== "string") continue;
      const attachments = Array.isArray(message.attachments) ? message.attachments : [];
      const body = typeof message.text === "string" ? message.text : attachments.length ? "Wiadomość zawiera załącznik; otwórz ją w aplikacji dostawcy." : "";
      if (!body) continue;
      const instagram = payload.object === "instagram";
      output.push({ providerId: entryId, channel: instagram ? "instagram_dm" : "messenger", messageId: message.mid,
        threadId: `${sender.id}_${recipient.id}`.slice(0, 500), sender: cleanText(sender.id, 500), body: cleanText(body, 20000),
        subject: "Wiadomość prywatna", timestamp: Number(event.timestamp) || undefined });
    }
    for (const rawChange of Array.isArray(entry.changes) ? entry.changes : []) {
      if (!rawChange || typeof rawChange !== "object") continue;
      const change = rawChange as Record<string, unknown>;
      const value = change.value as Record<string, unknown> | undefined;
      if (!value) continue;
      if (payload.object === "page" && change.field === "feed" && value.item === "comment" && typeof value.comment_id === "string") {
        const from = value.from as Record<string, unknown> | undefined;
        if (String(from?.id || "") === entryId) continue;
        output.push({ providerId: entryId, channel: "facebook_comments", messageId: value.comment_id, threadId: String(value.post_id || "").slice(0, 500),
          sender: cleanText(from?.name || from?.id, 500), body: cleanText(value.message, 20000),
          subject: "Komentarz na Facebooku", timestamp: Number(value.created_time) || undefined });
      }
      if (payload.object === "instagram" && change.field === "comments" && typeof value.id === "string") {
        const from = value.from as Record<string, unknown> | undefined;
        if (String(from?.id || "") === entryId) continue;
        const media = value.media as Record<string, unknown> | undefined;
        output.push({ providerId: entryId, channel: "instagram_comments", messageId: value.id, threadId: String(media?.id || "").slice(0, 500),
          sender: cleanText(from?.username || from?.id, 500), body: cleanText(value.text, 20000),
          subject: "Komentarz na Instagramie", timestamp: Number(value.timestamp) || undefined });
      }
    }
  }
  return output.slice(0, 100);
}

async function saveIncoming(service: NonNullable<ReturnType<typeof createServiceClient>>, event: Incoming, object: WebhookObject) {
  const provider = "meta";
  const query = service.from("organization_meta_pages").select("organization_id,page_id,instagram_account_id").eq("is_available", true);
  const { data } = object === "instagram" ? await query.eq("instagram_account_id", event.providerId) : await query.eq("page_id", event.providerId);
  const page = data?.find(item => object === "instagram" ? item.instagram_account_id === event.providerId : item.page_id === event.providerId);
  const organizationId = page?.organization_id || "";
  if (!organizationId) return false;
  const { data: integration } = await service.from("organization_integrations").select("connection_status").eq("organization_id", organizationId).eq("provider", provider).maybeSingle();
  if (integration?.connection_status !== "connected") return false;
  // Prywatne rozmowy z listy wyjątków: nie zapisujemy ich i AI ich nie widzi.
  const exclusions = await loadExclusions(service, organizationId);
  if (exclusions === null || matchesExclusion(event.sender, exclusions)) return true;
  const timestamp = Number(event.timestamp) || Date.now();
  const receivedAt = new Date(timestamp < 100_000_000_000 ? timestamp * 1000 : timestamp).toISOString();
  const { data: existing } = await service.from("inbox_cases").select("id").eq("organization_id", organizationId).eq("channel", event.channel).eq("source_message_id", event.messageId).maybeSingle();
  if (existing) return true;
  const { data: inserted, error } = await service.from("inbox_cases").insert({ organization_id: organizationId, channel: event.channel,
    source_message_id: event.messageId.slice(0, 500), source_thread_id: event.threadId || null, sender: event.sender,
    source_account_id: event.providerId, received_at: receivedAt, subject: event.subject, message_body: event.body, status: "new" }).select("id").single();
  if (error || !inserted) return error?.code === "23505";
  await service.from("inbox_case_history").insert({ organization_id: organizationId, case_id: inserted.id, event_type: "received", details: { channel: event.channel, provider } });
  // AI (segregowanie w paczkach, potem szkic) robi kolejka w harmonogramie — zwykle w ciągu 1–2 minut.
  return true;
}

async function saveWhatsApp(service: NonNullable<ReturnType<typeof createServiceClient>>, message: WhatsAppIncoming) {
  const { data: number } = await service.from("organization_whatsapp_numbers").select("organization_id").eq("phone_number_id", message.phoneNumberId).maybeSingle();
  const organizationId = number?.organization_id || "";
  if (!organizationId) return false;
  const { data: integration } = await service.from("organization_integrations").select("connection_status").eq("organization_id", organizationId).eq("provider", "whatsapp").maybeSingle();
  if (integration?.connection_status !== "connected") return false;
  const exclusions = await loadExclusions(service, organizationId);
  if (exclusions === null || matchesExclusion(message.sender, exclusions)) return true;
  const timestamp = Number(message.timestamp) || Date.now() / 1000;
  const receivedAt = new Date(timestamp < 100_000_000_000 ? timestamp * 1000 : timestamp).toISOString();
  const { data: inserted, error } = await service.from("inbox_cases").upsert({ organization_id: organizationId, channel: "whatsapp",
    source_message_id: message.messageId, source_thread_id: message.from, sender: message.sender, source_account_id: message.phoneNumberId,
    received_at: receivedAt, subject: "Wiadomość WhatsApp", message_body: message.body, status: "new" },
    { onConflict: "organization_id,channel,source_message_id", ignoreDuplicates: true }).select("id").maybeSingle();
  if (error || !inserted?.id) return !error;
  await service.from("inbox_case_history").insert({ organization_id: organizationId, case_id: inserted.id, event_type: "received", details: { channel: "whatsapp", provider: "whatsapp" } });
  return true;
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const challenge = query.get("hub.challenge");
  if (!verifyWebhookChallenge(query.get("hub.mode"), query.get("hub.verify_token")?.trim() ?? null, process.env.META_WEBHOOK_VERIFY_TOKEN?.trim(), challenge)) return new NextResponse(null, { status: 403 });
  return new NextResponse(challenge, { status: 200, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (contentLength > MAX_BODY_BYTES) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  const raw = new Uint8Array(await request.arrayBuffer());
  if (raw.byteLength > 1_000_000) return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  if (!verifyWebhookSignature(raw, request.headers.get("x-hub-signature-256"), process.env.META_APP_SECRET?.trim() || "")) return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  let payload: Record<string, unknown>;
  try { payload = JSON.parse(new TextDecoder().decode(raw)); } catch { return NextResponse.json({ error: "Invalid JSON" }, { status: 400 }); }
  if (payload.object === "whatsapp_business_account") {
    const messages = normalizeWhatsAppWebhook(payload);
    const service = createServiceClient();
    if (messages.length && !service) return NextResponse.json({ error: "Webhook storage unavailable" }, { status: 503 });
    for (const message of messages) await saveWhatsApp(service!, message);
    return NextResponse.json({ received: true }, { headers: { "Cache-Control": "no-store" } });
  }
  if (payload.object !== "page" && payload.object !== "instagram") return NextResponse.json({ received: true });
  const events = normalize(payload);
  const service = createServiceClient();
  if (events.length && !service) return NextResponse.json({ error: "Webhook storage unavailable" }, { status: 503 });
  for (const event of events) await saveIncoming(service!, event, payload.object as WebhookObject);
  return NextResponse.json({ received: true }, { headers: { "Cache-Control": "no-store" } });
}
