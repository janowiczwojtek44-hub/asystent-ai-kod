import { loadExclusions, withoutExcluded } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { isTemporary } from "@/lib/inbox/scheduled-status.mjs";
import { isAppNotification, senderAddress } from "@/lib/inbox/automated.mjs";
import { mailDate } from "@/lib/inbox/mail-text.mjs";
import { storeMail } from "@/lib/inbox/store";
import { SHORT_BREAK } from "@/lib/outage";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { getGmailAutomationAccess } from "@/lib/integrations/gmail-server";
import { getOutlookAccessForOrganization } from "@/lib/integrations/outlook-server";
import { listGmailMessages, getGmailMessage, listGmailSent } from "@/lib/integrations/gmail-api.mjs";
import { listOutlookMessages, listOutlookSent } from "@/lib/integrations/microsoft-graph.mjs";
import { closeAnsweredOutside } from "@/lib/inbox/outside-server";
import type { SentMail } from "@/lib/integrations/mail-protocols.mjs";
import { syncImapMailbox } from "@/lib/integrations/imap-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ channel: z.enum(["gmail", "other_email", "imap_email"]) });
// Outbound requests per invocation are limited, so a sync only stores
// mail in a few batched queries. AI processing runs per message in separate
// requests (the browser calls /process for each returned case id).
const MAX_NEW = 8;

type Incoming = { id: string; threadId: string | null; from: string; subject: string; body: string; date: string | null };

/** "Sprawdź teraz": stores recent mail in the inbox and returns new case ids for processing. */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Wybierz skrzynkę pocztową." }, { status: 400 });
  const { organizationId, userId } = context.actor;
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa skrzynki jest niedostępna." }, { status: 503 });
  const channel = parsed.data.channel;
  if (channel === "imap_email") {
    const result = await syncImapMailbox(service, organizationId, userId, { signal: request.signal, processInline: false });
    if (!result.ok) return NextResponse.json({ error: result.message }, { status: result.status });
    return NextResponse.json({ added: result.added, caseIds: result.caseIds }, { headers: { "Cache-Control": "no-store" } });
  }

  let messages: Incoming[] = [];
  let accountId = "";
  /** Co ktoś z firmy wysłał z telefonu w ostatnich dniach. Bez tego odczytu poczta i tak się pobierze. */
  let sent: SentMail[] | null = null;
  try {
    if (channel === "gmail") {
      const access = await getGmailAutomationAccess(organizationId, userId);
      if (!access.ok && isTemporary(access.code)) return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
      if (!access.ok) return NextResponse.json({ error: access.code === "gmail_not_connected" ? "Połącz Gmail w Integracjach." : access.code === "gmail_feature_disabled" ? "Twój pakiet nie obejmuje skrzynki Gmail." : "Gmail wymaga ponownej autoryzacji w Integracjach.", code: access.code }, { status: 409 });
      accountId = access.email.slice(0, 100);
      const summaries = await listGmailMessages(access.accessToken, { query: "in:inbox newer_than:7d -category:promotions -category:social", maxResults: 20 });
      // Wyjątków nie zapisujemy, więc wracałyby przy każdym sprawdzeniu. Na końcu listy nie zajmują miejsca klientom.
      const rules = await loadExclusions(service, organizationId);
      if (!rules) return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
      const later = (from: string) => matchesExclusion(from, rules) || senderAddress(from) === access.email.toLowerCase();
      const ids = [...summaries.filter(summary => !later(summary.from)), ...summaries.filter(summary => later(summary.from))].map(summary => summary.id);
      const { data: known } = ids.length ? await service.from("inbox_cases").select("source_message_id").eq("organization_id", organizationId).eq("channel", "gmail").in("source_message_id", ids) : { data: [] };
      const knownIds = new Set((known || []).map(row => row.source_message_id));
      for (const id of ids.filter(value => !knownIds.has(value)).slice(0, MAX_NEW)) {
        const message = await getGmailMessage(access.accessToken, id, { own: access.email });
        messages.push({ id: message.id, threadId: message.threadId || null, from: message.from, subject: message.subject, body: message.body, date: mailDate(message.date) });
      }
      sent = await listGmailSent(access.accessToken, { sinceDays: 7, limit: 50 }).catch(() => null);
    } else {
      const access = await getOutlookAccessForOrganization(organizationId, userId);
      if (!access.ok) return NextResponse.json({ error: access.message }, { status: access.status });
      accountId = "microsoft_outlook";
      const list = await listOutlookMessages(access.accessToken, { top: 20 });
      messages = list.slice(0, 20).map((message: { id: string; threadId?: string; from: string; subject: string; body: string; date?: string }) => ({ id: message.id, threadId: message.threadId || null, from: message.from, subject: message.subject, body: message.body, date: mailDate(message.date) }));
      sent = await listOutlookSent(access.accessToken, { sinceDays: 7, limit: 100 }).catch(() => null);
    }
  } catch {
    return NextResponse.json({ error: "Dostawca poczty jest chwilowo niedostępny. Spróbuj ponownie za chwilę." }, { status: 502 });
  }
  // Prywatne rozmowy z listy wyjątków w ogóle nie trafiają do aplikacji.
  const allowed = await withoutExcluded(service, organizationId, messages, message => message.from);
  if (!allowed) return NextResponse.json({ error: SHORT_BREAK }, { status: 503 });
  messages = allowed.filter(message => !isAppNotification(message.body));
  if (!messages.length) {
    await closeAnsweredOutside(service, organizationId, sent);
    return NextResponse.json({ added: 0, caseIds: [] }, { headers: { "Cache-Control": "no-store" } });
  }

  const saved = await storeMail(service, messages.map(message => ({
    organization_id: organizationId, channel, source_message_id: message.id.slice(0, 500), source_thread_id: message.threadId, source_account_id: accountId,
    sender: message.from.slice(0, 500), received_at: message.date, subject: message.subject.slice(0, 500), message_body: message.body.slice(0, 20000), status: "new", priority: 0,
  })));
  if (!saved) return NextResponse.json({ error: "Nie udało się zapisać wiadomości w skrzynce." }, { status: 503 });
  const stored = saved.map(row => row.id).slice(0, MAX_NEW);
  if (stored.length) await service.from("inbox_case_history").insert(stored.map(caseId => ({ organization_id: organizationId, case_id: caseId, actor_user_id: userId, event_type: "received", details: { channel, manual_sync: true } })));
  const answered = new Set(await closeAnsweredOutside(service, organizationId, sent)), caseIds = stored.filter(id => !answered.has(id));
  return NextResponse.json({ added: caseIds.length, caseIds }, { headers: { "Cache-Control": "no-store" } });
}
