import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MISSING_KNOWLEDGE_CODE } from "@/lib/inbox/channels";

/** Każdy szkic to osobne zapytanie do AI, a po miesiącu nikt już nie czeka na odpowiedź. */
const AT_ONCE = 10, WAITING_MS = 30 * 24 * 60 * 60 * 1000;
type Row = { id: string; channel: string; in_review: boolean; reply_draft: string | null; ai_draft: string | null };

/**
 * Odpowiedź jest już w bazie wiedzy, więc asystent pisze jeszcze raz do osób, które o to pytały. Zwraca, ile szkiców powstanie.
 * Szkicu poprawionego przez człowieka nie ruszamy, a gdzie AI nie pisze odpowiedzi, tam nic nie zlecamy.
 */
export async function draftAgain(service: SupabaseClient, organizationId: string, caseIds: string[], now = new Date()) {
  const ids = [...new Set(caseIds)].slice(0, 100);
  if (!ids.length) return 0;
  const [waiting, modes, reviews] = await Promise.all([
    service.from("inbox_cases").select("id,channel,in_review,reply_draft,ai_draft").eq("organization_id", organizationId).in("id", ids).eq("last_error_code", MISSING_KNOWLEDGE_CODE)
      .in("reply_status", ["none", "suggested"]).neq("status", "resolved").eq("ai_paused", false).gte("received_at", new Date(now.getTime() - WAITING_MS).toISOString()).order("received_at", { ascending: false }),
    service.from("inbox_channel_settings").select("channel,mode").eq("organization_id", organizationId).in("mode", ["suggest", "automatic"]),
    service.from("mailbox_reviews").select("channel").eq("organization_id", organizationId).eq("drafts", true),
  ]);
  const writes = new Set((modes.data || []).map(row => row.channel)), reviewed = new Set((reviews.data || []).map(row => row.channel));
  const again = ((waiting.data || []) as Row[]).filter(row => (writes.has(row.channel) || (row.in_review && reviewed.has(row.channel))) && (!row.reply_draft || row.reply_draft === row.ai_draft)).slice(0, AT_ONCE).map(row => row.id);
  if (!again.length) return 0;
  // Kod braku wiedzy zostaje do końca pisania: po nim kolejka poznaje sprawę starszą niż jej zwykłe trzy dni.
  const { data, error } = await service.from("inbox_cases").update({ needs_ai_reply: true, reply_status: "none", reply_draft: null, ai_attempts: 0, ai_retry_at: null, updated_at: now.toISOString() })
    .eq("organization_id", organizationId).in("id", again).in("reply_status", ["none", "suggested"]).neq("status", "resolved").select("id");
  if (error) { console.error("Drafts not queued again", { code: error.code || "network" }); return 0; }
  return data?.length || 0;
}
