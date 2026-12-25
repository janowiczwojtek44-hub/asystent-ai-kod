import { NextRequest, NextResponse } from "next/server";
import { getInboxActor } from "@/lib/inbox/actor";
import { hasSameOrigin } from "@/lib/http";
import { createServiceClient } from "@/lib/supabase/service";
import { processInboxCase } from "@/lib/inbox/processor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Params = { params: Promise<{ caseId: string }> };

/** Processes one inbox case. By default a human-triggered redraft (never sends); with respectMode the channel mode applies. */
export async function POST(request: NextRequest, { params }: Params) {
  if (!hasSameOrigin(request)) return NextResponse.json({ error: "Nieprawidłowe źródło żądania." }, { status: 403 });
  const context = await getInboxActor();
  if (!context.ok) return NextResponse.json({ error: context.message }, { status: context.status });
  const { caseId } = await params;
  const service = createServiceClient();
  if (!service) return NextResponse.json({ error: "Usługa skrzynki jest niedostępna." }, { status: 503 });
  const { data: owned } = await context.actor.client.from("inbox_cases").select("id").eq("organization_id", context.actor.organizationId).eq("id", caseId).maybeSingle();
  if (!owned) return NextResponse.json({ error: "Nie znaleziono wiadomości." }, { status: 404 });
  // respectMode: apply the channel's chosen mode (used right after "Sprawdź teraz");
  // otherwise a human asked for a fresh draft, which never sends on its own.
  const body = await request.json().catch(() => ({})) as { respectMode?: unknown };
  const result = await processInboxCase(service, context.actor.organizationId, context.actor.userId, caseId, { force: body?.respectMode !== true, signal: request.signal });
  if (!result.ok) return NextResponse.json({ error: result.message, code: result.code }, { status: result.code === "case_not_found" ? 404 : 409 });
  const { data: updated } = await context.actor.client.from("inbox_cases")
    .select("id,channel,source_message_id,source_thread_id,source_account_id,sender,received_at,subject,message_body,category_keys,summary,important_reason,suggested_action,status,priority,ai_paused,reply_draft,reply_status,last_error_code,updated_at,last_analyzed_at,needs_ai_reply,ai_retry_at")
    .eq("organization_id", context.actor.organizationId).eq("id", caseId).maybeSingle();
  return NextResponse.json({ result, case: updated }, { headers: { "Cache-Control": "no-store" } });
}
