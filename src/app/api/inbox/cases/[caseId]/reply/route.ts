import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { sendInboxReply, recordInboxSend } from "@/lib/inbox/send";
import { markCaseQuotesSent } from "@/lib/quotes/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ caseId: string }> };
const schema = z.object({ body: z.string().trim().min(1).max(10000), confirmed: z.literal(true) });

/** Sends a reply that a human has reviewed and approved. */
export async function POST(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Potwierdź wysyłkę i wpisz odpowiedź." }, { status: 400 });
  const { client: db, organizationId, userId } = context.actor;
  const { caseId } = await params;
  const { data: item, error } = await db.from("inbox_cases").select("id,channel,source_message_id,source_thread_id,source_account_id,received_at,reply_status,sender,subject")
    .eq("organization_id", organizationId).eq("id", caseId).maybeSingle();
  if (error || !item) return NextResponse.json({ error: "Nie znaleziono wiadomości." }, { status: 404 });
  if (item.reply_status === "sent") return NextResponse.json({ error: "Na tę wiadomość już odpowiedziano." }, { status: 409 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa wysyłki jest niedostępna." }, { status: 503 });
  const result = await sendInboxReply(service, organizationId, userId, item, parsed.data.body);
  await recordInboxSend(service, organizationId, userId, caseId, parsed.data.body, result, false);
  if (!result.ok) return NextResponse.json({ error: result.message, outcome: result.outcome }, { status: result.status });
  // An approved draft that carried an offer link means the offer went out.
  await markCaseQuotesSent(service, organizationId, caseId, userId).catch(() => undefined);
  return NextResponse.json({ sent: true });
}
