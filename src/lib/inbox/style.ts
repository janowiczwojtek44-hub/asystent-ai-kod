import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { COMMENT_CHANNELS, isCommentChannel } from "@/lib/inbox/channels";
import { styleExamples, type EditedReply, type StyleExample } from "@/lib/inbox/style-examples.mjs";

/** Tyle ostatnich poprawek czytamy, żeby wybrać kilka różnych i rozpoznać podpis właściciela. */
const READ = 30;
const isMail = (channel: string) => ["gmail", "other_email", "imap_email"].includes(channel);

/**
 * Jak właściciel poprawiał szkice AI: przykłady stylu do instrukcji, już bez danych klientów.
 * Publiczny komentarz pisze się inaczej niż prywatną wiadomość, więc ich nie mieszamy, a maile i czaty stawiamy na początku swoich.
 */
export async function loadStyleExamples(service: SupabaseClient, organizationId: string, channel: string, keep: string[]): Promise<StyleExample[]> {
  const comments = `(${COMMENT_CHANNELS.join(",")})`, edited = service.from("inbox_cases").select("channel,sender,ai_draft,reply_draft").eq("organization_id", organizationId).eq("reply_edited", true);
  const { data, error } = await (isCommentChannel(channel) ? edited.in("channel", [...COMMENT_CHANNELS]) : edited.not("channel", "in", comments)).order("updated_at", { ascending: false }).limit(READ);
  // Bez przykładów odpowiedź nadal powstanie, tylko w stylu ogólnym.
  if (error) { console.error("Style examples not loaded", { code: error.code || "network" }); return []; }
  const rows = (data || []) as Array<EditedReply & { channel: string }>;
  return styleExamples([...rows.filter(row => isMail(row.channel) === isMail(channel)), ...rows.filter(row => isMail(row.channel) !== isMail(channel))], { keep });
}
