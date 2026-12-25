import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { providerErrorMessage } from "@/lib/ai/provider";
import { TRIAGE_BATCH_SIZE } from "@/lib/ai/models.mjs";
import { triageCases } from "@/lib/inbox/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const schema = z.object({ caseIds: z.array(z.string().uuid()).min(1).max(TRIAGE_BATCH_SIZE * 2) });
const FIELDS = "id,channel,source_message_id,source_thread_id,source_account_id,sender,subject,message_body,received_at,ai_paused,reply_status,status,category_keys,summary,priority,important_reason,suggested_action,last_analyzed_at,last_error_code,needs_ai_reply,ai_attempts";

/** „Sprawdź teraz”: segreguje nowe wiadomości jednym zapytaniem do AI (zamiast jednego na wiadomość). */
export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Brak wiadomości do posegregowania." }, { status: 400 });
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa skrzynki jest niedostępna." }, { status: 503 });
  const { organizationId, userId } = context.actor;
  const { data: modes } = await service.from("inbox_channel_settings").select("channel").eq("organization_id", organizationId).in("mode", ["triage", "suggest", "automatic"]);
  const channels = (modes || []).map(row => row.channel as string);
  if (!channels.length) return NextResponse.json({ triaged: 0, message: "Kanały mają wyłączone AI." });
  // Ten sam lease co kolejka w tle: wiadomość przetwarza tylko jeden proces.
  const now = new Date();
  const { data: claimed } = await service.from("inbox_cases").update({ ai_retry_at: new Date(now.getTime() + 10 * 60 * 1000).toISOString() })
    .eq("organization_id", organizationId).in("id", parsed.data.caseIds).in("channel", channels).is("last_analyzed_at", null)
    .eq("reply_status", "none").eq("ai_paused", false).or(`ai_retry_at.is.null,ai_retry_at.lte.${now.toISOString()}`).select(FIELDS);
  if (!claimed?.length) return NextResponse.json({ triaged: 0, message: "Wiadomości są już w kolejce AI." });
  const result = await triageCases(service, organizationId, userId, claimed, { signal: request.signal });
  if (!result.ok) return NextResponse.json({ triaged: 0, code: result.code, message: providerErrorMessage(result.code, { queued: true }) }, { headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ triaged: result.triaged, finished: result.finished.length }, { headers: { "Cache-Control": "no-store" } });
}
