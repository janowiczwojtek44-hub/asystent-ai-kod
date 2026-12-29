import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { senderAddress } from "@/lib/inbox/automated.mjs";
import { isCommentChannel } from "@/lib/inbox/channels";
import { answeredWith, byTime, learnedSenders, pausedThreads, threadKey, type ConversationRow } from "@/lib/inbox/conversation.mjs";
import { readableMessage } from "@/lib/inbox/readable.mjs";

export const MAIL_CHANNELS = ["gmail", "other_email", "imap_email"];
/** Wiadomość taka, jaką widzi Skrzynka. */
export const CASE_COLUMNS = "id,channel,source_message_id,source_thread_id,source_account_id,sender,received_at,subject,message_body,category_keys,summary,important_reason,suggested_action,status,priority,ai_paused,reply_draft,ai_sources,reply_status,last_error_code,updated_at,last_analyzed_at,needs_ai_reply,ai_retry_at,in_review,needs_reply,answered_elsewhere_at";
const KEY_COLUMNS = "id,channel,sender,subject,source_thread_id,received_at";
/** Tyle ostatnich zmian zrobionych ręcznie czytamy, żeby wiedzieć, kogo właściciel uznał za reklamę i gdzie odpisuje sam. */
const LEARNED_WINDOW = 500;

/** Maile z dokładnie tego adresu. Znaki _ i % w adresie nie są tu symbolami wieloznacznymi. */
export async function mailFrom<Row extends ConversationRow>(db: SupabaseClient, organizationId: string, address: string, columns: string, limit = 60): Promise<Row[]> {
  if (!address) return [];
  const { data } = await db.from("inbox_cases").select(columns).eq("organization_id", organizationId).in("channel", MAIL_CHANNELS)
    .ilike("sender", `%${address.replace(/[\\%_]/g, "\\$&")}%`).order("received_at", { ascending: false, nullsFirst: false }).limit(limit);
  return ((data || []) as unknown as Row[]).filter(row => senderAddress(row.sender) === address);
}

/** Pozostałe wiadomości z tej samej rozmowy, od najstarszej. Komentarz nie ma rozmowy: każdy jest osobno. */
export async function conversationRows<Row extends ConversationRow>(db: SupabaseClient, organizationId: string, item: ConversationRow, columns: string, limit = 60): Promise<Row[]> {
  if (isCommentChannel(item.channel)) return [];
  let rows: Row[];
  if (MAIL_CHANNELS.includes(item.channel)) rows = await mailFrom<Row>(db, organizationId, senderAddress(item.sender), columns, limit);
  else {
    const query = db.from("inbox_cases").select(columns).eq("organization_id", organizationId).eq("channel", item.channel);
    const { data } = await (item.source_thread_id ? query.eq("source_thread_id", item.source_thread_id) : query.eq("sender", item.sender || "")).order("received_at", { ascending: false, nullsFirst: false }).limit(limit);
    rows = (data || []) as unknown as Row[];
  }
  const key = threadKey(item);
  return rows.filter(row => row.id !== item.id && threadKey(row) === key).sort(byTime);
}

/** Odpowiedź wyszła, więc wcześniejsze wiadomości z tej rozmowy też już nie czekają. Automat nie zamyka spraw, które miały trafić do właściciela. */
export async function closeAnswered(service: SupabaseClient, organizationId: string, actorUserId: string | null, caseId: string, automated: boolean) {
  const { data: item } = await service.from("inbox_cases").select(KEY_COLUMNS).eq("organization_id", organizationId).eq("id", caseId).maybeSingle<ConversationRow>();
  if (!item) return;
  const rows = await conversationRows<ConversationRow>(service, organizationId, item, `${KEY_COLUMNS},status,reply_status,last_error_code`);
  const answered = answeredWith(item, rows).filter(row => !automated || (row.status !== "owner_decision" && !row.last_error_code));
  if (!answered.length) return;
  const { error } = await service.from("inbox_cases").update({ status: "resolved", needs_ai_reply: false, ai_retry_at: null, updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId).in("id", answered.map(row => row.id)).not("reply_status", "in", "(sent,approved)");
  if (!error) await service.from("inbox_case_history").insert(answered.map(row => ({ organization_id: organizationId, case_id: row.id, actor_user_id: actorUserId, event_type: "status_changed", details: { before: row.status, after: "resolved", answered_with: caseId } })));
}

/** Czego nauczyły nas ręczne zmiany w Skrzynce: adresy reklamodawców i rozmowy, w których AI ma nie pisać. */
export async function loadLearned(service: SupabaseClient, organizationId: string) {
  const { data } = await service.from("inbox_case_history").select(`event_type,details,inbox_cases!inner(${KEY_COLUMNS})`).eq("organization_id", organizationId)
    .in("event_type", ["category_changed", "handoff"]).order("created_at", { ascending: false }).limit(LEARNED_WINDOW);
  const events = (data || []).map(row => {
    const details = (row.details || {}) as { before?: unknown; after?: unknown }, item = row.inbox_cases as unknown as ConversationRow;
    return { type: row.event_type as string, item, sender: item.sender, before: details.before, after: details.after };
  });
  return { ...learnedSenders(events.filter(event => event.type === "category_changed")), paused: pausedThreads(events.filter(event => event.type === "handoff")) };
}

export type Turn = { from: "client" | "company"; text: string };
/** Wcześniejsze wiadomości rozmowy dla AI, od najstarszej: co napisał klient i co firma już odpisała. */
export function earlierTurns(rows: Array<ConversationRow & { message_body?: string | null }>, item: ConversationRow, { max = 6000, each = 1200, turns = 10 } = {}): Turn[] {
  const list: Turn[] = [];
  let used = 0;
  for (const row of rows.filter(row => byTime(row, item) < 0).reverse()) {
    const answer = row.reply_status === "sent" ? String(row.reply_draft || "").trim().slice(0, each) : "";
    const question = readableMessage(row.message_body).text.slice(0, each);
    for (const turn of [{ from: "company" as const, text: answer }, { from: "client" as const, text: question }]) {
      if (!turn.text) continue;
      if (list.length >= turns || used + turn.text.length > max) return list.reverse();
      used += turn.text.length;
      list.push(turn);
    }
  }
  return list.reverse();
}
