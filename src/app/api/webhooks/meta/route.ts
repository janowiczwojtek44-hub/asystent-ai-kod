import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/service";
import { verifyWebhookChallenge, verifyWebhookSignature } from "@/lib/integrations/webhook-security.mjs";
import { normalizeWhatsAppWebhook } from "@/lib/integrations/meta-graph.mjs";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { cleanText } from "@/lib/inbox/mail-text.mjs";
import { OutageError, mustRead, mustSave } from "@/lib/outage";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const MAX_BODY_BYTES = 1_000_000;
type Incoming = { providerId: string; channel: string; messageId: string; threadId: string; sender: string; body: string; subject: string; timestamp?: number };
type Service = NonNullable<ReturnType<typeof createServiceClient>>;
/** Przy dużym ruchu Meta łączy powiadomienia w paczki, najwyżej po tyle zmian. */
const MAX_EVENTS = 1000;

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
  return output.slice(0, MAX_EVENTS);
}

const whatsAppEvents = (payload: Record<string, unknown>): Incoming[] => normalizeWhatsAppWebhook(payload).map(message => ({ providerId: message.phoneNumberId, channel: "whatsapp", messageId: message.messageId,
  threadId: message.from, sender: message.sender, body: message.body, subject: "Wiadomość WhatsApp", timestamp: Number(message.timestamp) || undefined }));

/** Meta podaje czas raz w sekundach, raz w milisekundach. Bez sensownej daty liczy się chwila odebrania. */
function receivedAt(timestamp = 0) {
  const time = timestamp < 100_000_000_000 ? timestamp * 1000 : timestamp;
  return new Date(time > 0 && time < Date.now() + 86_400_000 ? time : Date.now()).toISOString();
}

/** Zapisuje paczkę wiadomości jednej firmy. Powtórzone baza pomija sama, a gdy odrzuci wiersz z powodu złych danych, pozostałe zapisujemy po jednym. */
async function saveCases(service: Service, provider: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return;
  const saved = await service.from("inbox_cases").upsert(rows, { onConflict: "organization_id,channel,source_message_id", ignoreDuplicates: true }).select("id,organization_id,channel");
  if (!mustSave(saved)) {
    if (rows.length > 1) for (const row of rows) await saveCases(service, provider, [row]);
    return;
  }
  if (!saved.data?.length) return;
  // AI (segregowanie w paczkach, potem szkic) robi kolejka w harmonogramie, zwykle w ciągu 1–2 minut.
  const { error } = await service.from("inbox_case_history").insert(saved.data.map(row => ({ organization_id: row.organization_id, case_id: row.id, event_type: "received", details: { channel: row.channel, provider } })));
  // Wiadomość jest już w skrzynce, a przy ponownym dostarczeniu zostałaby pominięta, więc brak wpisu w historii nie może jej zatrzymać.
  if (error) console.error("Inbox history not recorded", { code: error.code || "network" });
}

/**
 * Zapisuje wszystko, co przysłała Meta. Gdy baza nie odpowiada, rzuca błąd zamiast udawać, że nie ma takiej firmy:
 * odpowiadamy wtedy 503 i Meta dostarcza tę samą paczkę jeszcze raz.
 */
async function store(service: Service, object: string, events: Incoming[]) {
  const provider = object === "whatsapp_business_account" ? "whatsapp" : "meta", accounts = [...new Set(events.map(event => event.providerId))];
  const owners = provider === "whatsapp" ? await service.from("organization_whatsapp_numbers").select("organization_id,account:phone_number_id").in("phone_number_id", accounts)
    : object === "instagram" ? await service.from("organization_meta_pages").select("organization_id,page_id,account:instagram_account_id").eq("is_available", true).in("instagram_account_id", accounts)
      : await service.from("organization_meta_pages").select("organization_id,page_id,account:page_id").eq("is_available", true).in("page_id", accounts);
  mustRead(owners);
  if (!owners.data?.length) return;
  const active = await service.from("organization_integrations").select("organization_id,selected_meta_page_id,connected_at").eq("provider", provider).eq("connection_status", "connected")
    .in("organization_id", [...new Set(owners.data.map(row => row.organization_id))]);
  mustRead(active);
  // Tę samą stronę mogą mieć dwie firmy. Wiadomość dostaje jedna, inaczej klient dostałby dwie odpowiedzi. Zawsze ta sama: ta, która wybrała tę stronę w aplikacji,
  // a gdy to nie rozstrzyga, ta, która połączyła konto wcześniej.
  const links = new Map(active.data?.map(row => [row.organization_id as string, row])), rows = owners.data as Array<{ organization_id: string; account: string; page_id?: string }>;
  const order = (row: typeof rows[number]) => { const link = links.get(row.organization_id); return [row.page_id && link?.selected_meta_page_id === row.page_id ? "0" : "1", link?.connected_at || "9", row.organization_id].join(" "); };
  const candidates = rows.filter(row => links.has(row.organization_id)).map(row => ({ ...row, order: order(row) })).sort((a, b) => a.order < b.order ? -1 : 1);
  const collecting = new Map<string, boolean>(), ownerOf = new Map<string, string>();
  for (const { account, organization_id } of candidates) {
    if (ownerOf.has(account)) continue;
    // Firma bez planu nie widzi Skrzynki, a po 30 dniach od końca próby (albo gdy sama to zatrzyma) nie mamy już powodu przechowywać rozmów jej klientów.
    if (!collecting.has(organization_id)) {
      const collects = await service.rpc("collects_inbox", { target_organization_id: organization_id });
      mustRead(collects);
      collecting.set(organization_id, collects.data === true);
    }
    if (collecting.get(organization_id)) ownerOf.set(account, organization_id);
  }
  for (const organizationId of new Set(ownerOf.values())) {
    // Prywatne rozmowy z listy wyjątków nie trafiają do aplikacji. Bez tej listy nie wiemy, czy wolno zapisać wiadomość.
    const exclusions = await loadExclusions(service, organizationId);
    if (exclusions === null) throw new OutageError("Exclusions unavailable");
    await saveCases(service, provider, events.filter(event => ownerOf.get(event.providerId) === organizationId && !matchesExclusion(event.sender, exclusions)).map(event => ({
      organization_id: organizationId, channel: event.channel, source_message_id: event.messageId.slice(0, 500), source_thread_id: event.threadId || null, source_account_id: event.providerId,
      sender: event.sender, received_at: receivedAt(event.timestamp), subject: event.subject, message_body: event.body, status: "new",
    })));
  }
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
  const object = String(payload.object || "");
  const events = object === "whatsapp_business_account" ? whatsAppEvents(payload) : object === "page" || object === "instagram" ? normalize(payload) : [];
  if (events.length) {
    const service = createServiceClient();
    if (!service) return NextResponse.json({ error: "Webhook storage unavailable" }, { status: 503 });
    try { await store(service, object, events); }
    catch (error) {
      if (!(error instanceof OutageError)) console.error("Meta webhook failed", { error: error instanceof Error ? error.name : "unknown" });
      return NextResponse.json({ error: "Webhook storage unavailable" }, { status: 503 });
    }
  }
  return NextResponse.json({ received: true }, { headers: { "Cache-Control": "no-store" } });
}
