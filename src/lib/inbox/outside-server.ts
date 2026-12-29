import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConversationRow } from "@/lib/inbox/conversation.mjs";
import { answeredOutside, REVIEW_DAYS } from "@/lib/inbox/mail-review.mjs";
import { MAIL_CHANNELS } from "@/lib/inbox/thread";
import type { SentMail } from "@/lib/integrations/mail-protocols.mjs";

export type OpenMail = ConversationRow & { status: string; reply_status: string; answered_elsewhere_at: string | null };
const COLUMNS = "id,channel,sender,subject,source_thread_id,received_at,status,reply_status,answered_elsewhere_at";

/** Maile, na które w aplikacji nikt jeszcze nie odpisał. Bez zaplanowanych: tam właściciel już zdecydował. */
export async function openMail(db: SupabaseClient, organizationId: string): Promise<OpenMail[]> {
  const { data, error } = await db.from("inbox_cases").select(COLUMNS).eq("organization_id", organizationId).in("channel", MAIL_CHANNELS).neq("status", "resolved")
    .in("reply_status", ["none", "suggested", "failed", "unknown"]).gte("received_at", new Date(Date.now() - REVIEW_DAYS * 86400000).toISOString()).order("received_at", { ascending: false }).limit(300);
  if (error) console.error("Open mail read failed", { code: error.code || "network" });
  return (data || []) as unknown as OpenMail[];
}

/** Zamyka rozmowy, na które ktoś odpisał z telefonu albo z programu pocztowego. Zwraca numery zamkniętych wiadomości. */
export async function closeOutside(service: SupabaseClient, organizationId: string, open: OpenMail[], sent: SentMail[] | null): Promise<string[]> {
  const answers = answeredOutside(open, sent).map(({ item, at }) => ({ id: item.id, at }));
  if (!answers.length) return [];
  const { data, error } = await service.rpc("close_answered_outside", { target_organization_id: organizationId, answers });
  if (error) { console.error("Answered conversations not closed", { code: error.code || "network" }); return []; }
  return (data || []) as string[];
}

/** To samo po zwykłym sprawdzeniu poczty: czyta otwarte sprawy tylko wtedy, gdy ostatnio coś z tej skrzynki wyszło. */
export async function closeAnsweredOutside(service: SupabaseClient, organizationId: string, sent: SentMail[] | null) {
  return sent?.length ? closeOutside(service, organizationId, await openMail(service, organizationId), sent) : [];
}
