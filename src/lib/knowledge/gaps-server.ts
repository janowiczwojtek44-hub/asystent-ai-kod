import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { gapQuestion, groupGaps, sameQuestion, type GapRow } from "@/lib/knowledge/gaps.mjs";
import { redactPersonalData, replaceTokens } from "@/lib/privacy/redact.mjs";

const COLUMNS = "id,case_id,question,status,created_at";
const DAY = 86_400_000;
export type PostTopic = { question: string; answered: boolean };

/** Zapisuje, czego klient chciał się dowiedzieć, a czego asystent nie wiedział. `text` jest już bez danych klienta. Błąd nie zatrzymuje obsługi wiadomości. */
export async function recordGap(service: SupabaseClient, organizationId: string, item: { id: string; channel: string }, text: string) {
  const question = gapQuestion(text), full = text.replace(/\s+/g, " ").trim();
  if (question.length < 3) return;
  const { data: known } = await service.from("knowledge_gaps").select(COLUMNS).eq("organization_id", organizationId).eq("case_id", item.id);
  const same = ((known || []) as GapRow[]).find(row => sameQuestion(row.question, question) || row.question === question);
  // Asystent pyta o to samo po raz drugi: dodana odpowiedź nie wystarczyła, więc pytanie znów czeka.
  const { error } = same ? same.status === "answered" ? await service.from("knowledge_gaps").update({ status: "open", closed_at: null }).eq("organization_id", organizationId).eq("id", same.id) : { error: null }
    : await service.from("knowledge_gaps").insert({ organization_id: organizationId, case_id: item.id, channel: item.channel, question, status: "open", details: full.length > question.length + 1 ? full.slice(0, 800) : "" });
  if (error && error.code !== "23505") console.error("Knowledge gap not recorded", { caseId: item.id, code: error.code || "network" });
}

/** Odpowiedź jest już w bazie wiedzy: zamyka wskazane pytania i wszystkie takie same od innych klientów. `cases`: rozmowy, w których padły. */
export async function answerGaps(db: SupabaseClient, organizationId: string, { ids = [], caseId = null }: { ids?: string[]; caseId?: string | null }) {
  const nothing = { closed: 0, cases: [] as string[] };
  if (!ids.length && !caseId) return nothing;
  const { data } = await db.from("knowledge_gaps").select(COLUMNS).eq("organization_id", organizationId).eq("status", "open").order("created_at", { ascending: false }).limit(1000);
  const open = (data || []) as GapRow[], chosen = open.filter(row => ids.includes(row.id) || (caseId !== null && row.case_id === caseId));
  const closed = open.filter(row => chosen.some(item => item.id === row.id || sameQuestion(item.question, row.question)));
  if (!closed.length) return nothing;
  const { error } = await db.from("knowledge_gaps").update({ status: "answered", closed_at: new Date().toISOString() }).eq("organization_id", organizationId).in("id", closed.map(row => row.id));
  if (error) { console.error("Knowledge gaps not closed", { code: error.code || "network" }); return nothing; }
  return { closed: closed.length, cases: closed.flatMap(row => row.case_id || []) };
}

/** Pytania klientów pogrupowane od najczęstszego. `status`: tylko te, które nadal czekają na odpowiedź. */
export async function loadGaps(db: SupabaseClient, organizationId: string, { from, to, openOnly = false, limit = 1000 }: { from?: string; to?: string; openOnly?: boolean; limit?: number } = {}) {
  let query = db.from("knowledge_gaps").select(COLUMNS).eq("organization_id", organizationId);
  if (openOnly) query = query.eq("status", "open");
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lt("created_at", to);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error("knowledge_gaps_unavailable");
  return groupGaps((data || []) as GapRow[]);
}

/**
 * O czym warto napisać post: o co klienci pytali w ostatnich trzech miesiącach. Pominiętych przez właściciela nie podpowiadamy.
 * `answered`: firma podała już odpowiedź, więc post ma co powiedzieć. Szkice, które powstają same, biorą tylko takie.
 * Idzie do AI i na ekran, więc jeszcze raz usuwamy wszystko, co wygląda na dane osoby.
 */
export async function postTopics(db: SupabaseClient, organizationId: string, { answeredOnly = false, limit = 6, now = Date.now() } = {}): Promise<PostTopic[]> {
  const { data } = await db.from("knowledge_gaps").select(COLUMNS).eq("organization_id", organizationId).neq("status", "dismissed").gte("created_at", new Date(now - 90 * DAY).toISOString())
    .order("created_at", { ascending: false }).limit(500);
  return groupGaps((data || []) as GapRow[]).filter(group => !answeredOnly || group.status === "answered").slice(0, limit)
    .map(group => ({ question: replaceTokens(redactPersonalData(group.question).text), answered: group.status === "answered" }));
}
