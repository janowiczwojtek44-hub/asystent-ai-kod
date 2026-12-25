import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { groupConversations, type ConversationRow } from "@/lib/inbox/conversation.mjs";
import { isOpenCase } from "@/lib/today/plan.mjs";

export type ShellStatus = { inbox: number; calendar: number; social: number };
/** Tylu najnowszych wiadomości wystarczy do liczby na ikonie: powyżej 99 i tak pokazujemy „99+”. */
const INBOX_WINDOW = 150;

/**
 * Liczby na ikonach menu. Czytane sesją użytkownika, więc o widoczności decyduje RLS.
 * Menu na nie nie czeka: przychodzą chwilę po ekranie, a błąd oznacza po prostu ikony bez liczb.
 */
export async function loadShellStatus(supabase: SupabaseClient, organizationId: string, can: { inbox: boolean; calendar: boolean; social: boolean }, now = new Date()): Promise<ShellStatus | null> {
  const at = now.toISOString();
  try {
    const [cases, matters, posts] = await Promise.all([
      can.inbox ? supabase.from("inbox_cases").select("id,channel,sender,subject,source_thread_id,received_at,category_keys,status,reply_status")
        .eq("organization_id", organizationId).neq("status", "resolved").not("reply_status", "in", "(sent,approved)")
        .order("received_at", { ascending: false, nullsFirst: false }).limit(INBOX_WINDOW) : null,
      // Nowe, zmienione i czekające na potwierdzenie. Wpłata, na którą klient ma jeszcze czas, sprawą nie jest.
      can.calendar ? supabase.from("visits").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).neq("kind", "block")
        .gt("ends_at", at).or("attention.not.is.null,and(status.eq.pending,deposit_asked_at.is.null),and(status.eq.pending,deposit_sent_at.not.is.null)") : null,
      can.social ? supabase.from("social_posts").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).in("status", ["pending_approval", "failed"]) : null,
    ]);
    const failed = [cases, matters, posts].find(result => result?.error)?.error;
    if (failed) console.error("Shell status read failed", { code: failed.code || "network" });
    return { inbox: groupConversations(((cases?.data || []) as ConversationRow[]).filter(row => isOpenCase(row))).length, calendar: matters?.count || 0, social: posts?.count || 0 };
  } catch {
    console.error("Shell status failed", { code: "network" });
    return null;
  }
}
