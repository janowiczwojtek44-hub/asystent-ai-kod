import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor, type InboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { emailOf, digitsOf } from "@/lib/inbox/exclusions.mjs";
import { CHANNEL_PROVIDER, disconnectedChannelMessage } from "@/lib/inbox/scheduled-status.mjs";
import { gmailByPasswordWorks } from "@/lib/integrations/mailbox.mjs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHANNELS = ["gmail", "other_email", "imap_email", "whatsapp", "messenger", "instagram_dm"] as const;
const createSchema = z.object({
  channel: z.enum(CHANNELS),
  caseId: z.string().uuid().optional(),
  recipient: z.string().trim().max(320).optional(),
  subject: z.string().trim().max(300).optional(),
  body: z.string().trim().min(1).max(8000),
  sendAt: z.string().datetime({ offset: true }),
});
const patchSchema = z.discriminatedUnion("action", [
  z.object({ id: z.string().uuid(), action: z.enum(["cancel", "retry"]) }),
  z.object({ id: z.string().uuid(), action: z.literal("edit"), body: z.string().trim().min(1).max(8000), subject: z.string().trim().max(300).optional(), sendAt: z.string().datetime({ offset: true }) }),
]);
const COLUMNS = "id,channel,case_id,recipient,subject,body,send_at,status,attempts,error_code,sent_at,created_at,sender_account,provider_message_id";

/** Stan konta, z którego wyjdzie wiadomość. Starsze rozmowy z Gmaila działają też po połączeniu go hasłem aplikacji. */
async function connectionStatus(db: InboxActor["client"], organizationId: string, channel: string, account?: string | null) {
  const { data } = await db.from("organization_integrations").select("provider,connection_status,provider_account_name,provider_account_email").eq("organization_id", organizationId);
  const status = data?.find(row => row.provider === CHANNEL_PROVIDER[channel])?.connection_status as string | undefined;
  return channel === "gmail" && status !== "connected" && gmailByPasswordWorks(data, account) ? "connected" : status;
}

export async function GET() {
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const { client: db, organizationId } = context.actor;
  const since = new Date(Date.now() - 14 * 86400000).toISOString();
  const { data, error } = await db.from("scheduled_messages").select(COLUMNS).eq("organization_id", organizationId)
    .or(`status.in.(scheduled,sending),updated_at.gte.${since}`)
    // Przypomnienia o wizytach mają swoje miejsce w kalendarzu. Tu pokazujemy tylko te, które nie wyszły.
    .or("kind.eq.message,status.eq.failed").order("send_at", { ascending: true }).limit(100);
  if (error) return NextResponse.json({ error: "Nie udało się pobrać zaplanowanych wiadomości." }, { status: 503 });
  return NextResponse.json({ messages: data || [] }, { headers: { "Cache-Control": "no-store" } });
}

/** Plans a message: a reply in a conversation (caseId) or a new e-mail / WhatsApp message. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Uzupełnij treść, kanał i termin wysyłki." }, { status: 400 });
  const { client: db, organizationId, userId } = context.actor;
  const input = parsed.data;
  const sendAt = new Date(input.sendAt);
  if (sendAt.getTime() < Date.now() - 60000) return NextResponse.json({ error: "Termin wysyłki już minął. Wybierz późniejszą godzinę." }, { status: 400 });
  if (sendAt.getTime() > Date.now() + 366 * 86400000) return NextResponse.json({ error: "Wiadomość można zaplanować najwyżej rok naprzód." }, { status: 400 });
  const { data: item } = input.caseId ? await db.from("inbox_cases").select("id,channel,sender,subject,source_account_id").eq("organization_id", organizationId).eq("id", input.caseId).maybeSingle() : { data: null };
  // Nie pozwalamy zaplanować wiadomości na kanale, który jest odłączony — inaczej nie wyjdzie o czasie.
  const connection = await connectionStatus(db, organizationId, input.channel, item?.source_account_id);
  if (connection !== "connected") return NextResponse.json({ error: disconnectedChannelMessage(input.channel, connection), code: "channel_disconnected" }, { status: 409 });
  let recipient = input.recipient || "";
  let subject = input.subject || "";
  if (input.caseId) {
    if (!item) return NextResponse.json({ error: "Nie znaleziono rozmowy." }, { status: 404 });
    if (item.channel !== input.channel) return NextResponse.json({ error: "Kanał nie zgadza się z rozmową." }, { status: 400 });
    recipient = String(item.sender || "").slice(0, 320);
    subject = subject || String(item.subject || "").slice(0, 300);
  } else if (["gmail", "other_email", "imap_email"].includes(input.channel)) {
    recipient = emailOf(recipient);
    if (!recipient) return NextResponse.json({ error: "Podaj poprawny adres e-mail odbiorcy." }, { status: 400 });
  } else if (input.channel === "whatsapp") {
    const digits = digitsOf(recipient);
    if (digits.length < 9 || digits.length > 15) return NextResponse.json({ error: "Podaj numer telefonu z kierunkowym, np. +48 600 100 200." }, { status: 400 });
    recipient = `+${digits.length === 9 ? `48${digits}` : digits}`;
  } else {
    return NextResponse.json({ error: "W Messengerze i na Instagramie można zaplanować tylko odpowiedź w istniejącej rozmowie." }, { status: 400 });
  }
  const { data, error } = await db.from("scheduled_messages").insert({ organization_id: organizationId, created_by: userId, channel: input.channel,
    case_id: input.caseId || null, recipient, subject, body: input.body, send_at: sendAt.toISOString() }).select(COLUMNS).single();
  if (error || !data) return NextResponse.json({ error: "Nie udało się zaplanować wiadomości." }, { status: 503 });
  if (input.caseId) {
    await db.from("inbox_cases").update({ reply_draft: input.body, reply_status: "approved", updated_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", input.caseId).neq("reply_status", "sent");
    await db.from("inbox_case_history").insert({ organization_id: organizationId, case_id: input.caseId, actor_user_id: userId, event_type: "reply_scheduled", details: { scheduled_message_id: data.id, send_at: data.send_at } });
  }
  return NextResponse.json({ message: data });
}

export async function PATCH(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Nieprawidłowa zmiana." }, { status: 400 });
  const { client: db, organizationId, userId } = context.actor;
  if (parsed.data.action === "edit") {
    // Edycja: tylko wiadomość, która jeszcze czeka. Warunek status=scheduled chroni przed zmianą w trakcie wysyłki.
    const input = parsed.data;
    const sendAt = new Date(input.sendAt);
    if (sendAt.getTime() < Date.now() - 60000) return NextResponse.json({ error: "Termin wysyłki już minął. Wybierz późniejszą godzinę." }, { status: 400 });
    if (sendAt.getTime() > Date.now() + 366 * 86400000) return NextResponse.json({ error: "Wiadomość można zaplanować najwyżej rok naprzód." }, { status: 400 });
    const now = new Date().toISOString();
    const { data: edited, error: editError } = await db.from("scheduled_messages")
      .update({ body: input.body, ...(input.subject !== undefined ? { subject: input.subject } : {}), send_at: sendAt.toISOString(), attempts: 0, error_code: null, updated_at: now })
      .eq("organization_id", organizationId).eq("id", input.id).eq("status", "scheduled").select(COLUMNS).maybeSingle();
    if (editError) return NextResponse.json({ error: "Nie udało się zapisać zmian." }, { status: 503 });
    if (!edited) return NextResponse.json({ error: "Tej wiadomości nie można już zmienić — właśnie się wysyła lub została wysłana." }, { status: 409 });
    if (edited.case_id) {
      await db.from("inbox_cases").update({ reply_draft: input.body, updated_at: now }).eq("organization_id", organizationId).eq("id", edited.case_id).neq("reply_status", "sent");
      await db.from("inbox_case_history").insert({ organization_id: organizationId, case_id: edited.case_id, actor_user_id: userId, event_type: "reply_scheduled", details: { scheduled_message_id: edited.id, send_at: edited.send_at, edited: true } });
    }
    return NextResponse.json({ message: edited });
  }
  if (parsed.data.action === "retry") {
    // Ponowienie: tylko wiadomość, która się nie udała. Wysyłka w tle zabierze ją w ciągu minuty.
    const { data: row } = await db.from("scheduled_messages").select("id,channel").eq("organization_id", organizationId).eq("id", parsed.data.id).eq("status", "failed").maybeSingle();
    if (!row) return NextResponse.json({ error: "Tej wiadomości nie można ponowić — sprawdź jej status." }, { status: 409 });
    const connection = await connectionStatus(db, organizationId, row.channel);
    if (connection !== "connected") return NextResponse.json({ error: disconnectedChannelMessage(row.channel, connection), code: "channel_disconnected" }, { status: 409 });
    const now = new Date().toISOString();
    const { data: retried, error: retryError } = await db.from("scheduled_messages").update({ status: "scheduled", send_at: now, attempts: 0, error_code: null, sent_at: null, sender_account: null, provider_message_id: null, provider_thread_id: null, updated_at: now })
      .eq("organization_id", organizationId).eq("id", row.id).eq("status", "failed").select(COLUMNS).maybeSingle();
    if (retryError || !retried) return NextResponse.json({ error: "Nie udało się ponowić wysyłki. Spróbuj za chwilę." }, { status: 503 });
    return NextResponse.json({ message: retried });
  }
  const { data, error } = await db.from("scheduled_messages").update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId).eq("id", parsed.data.id).eq("status", "scheduled").select("id,case_id").maybeSingle();
  if (error) return NextResponse.json({ error: "Nie udało się anulować wysyłki." }, { status: 503 });
  if (!data) return NextResponse.json({ error: "Tej wiadomości nie można już anulować — właśnie się wysyła lub została wysłana." }, { status: 409 });
  if (data.case_id) {
    await db.from("inbox_cases").update({ reply_status: "suggested", updated_at: new Date().toISOString() }).eq("organization_id", organizationId).eq("id", data.case_id).eq("reply_status", "approved");
    await db.from("inbox_case_history").insert({ organization_id: organizationId, case_id: data.case_id, actor_user_id: userId, event_type: "scheduled_cancelled", details: { scheduled_message_id: data.id } });
  }
  return NextResponse.json({ cancelled: true });
}
