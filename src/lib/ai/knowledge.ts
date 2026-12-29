import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

type KnowledgeRow = {
  title: string;
  content: string;
  applies_to: string[];
  applies_when: string;
  valid_from: string;
  valid_until: string | null;
};

/** Returns only current tenant facts, ranked by platform and simple lexical relevance. */
export async function getRelevantAiKnowledge(
  supabase: SupabaseClient,
  organizationId: string,
  query: string,
  platform: string,
) {
  const now = new Date().toISOString();
  const { data, error } = await supabase.from("organization_ai_knowledge")
    .select("title,content,applies_to,applies_when,valid_from,valid_until")
    .eq("organization_id", organizationId).eq("is_active", true)
    .lte("valid_from", now).or(`valid_until.is.null,valid_until.gt.${now}`).order("updated_at", { ascending: false })
    .limit(60);
  if (error || !Array.isArray(data)) throw new Error("Tenant AI knowledge could not be loaded");

  // Gmail połączony hasłem aplikacji trafia do kanału „imap_email”: fakty zapisane dla Gmaila nadal go dotyczą.
  const scopes = platform === "imap_email" ? [platform, "gmail"] : [platform];
  const words = [...new Set(query.toLocaleLowerCase("pl-PL").match(/[\p{L}\p{N}]{4,}/gu) || [])].slice(0, 30);
  return (data as KnowledgeRow[])
    .map(row => {
      const applies = Array.isArray(row.applies_to) ? row.applies_to : [];
      let score = scopes.some(scope => applies.includes(scope)) ? 3 : applies.includes("general") ? 1 : 0;
      const searchable = `${row.title} ${row.content} ${row.applies_when}`.toLocaleLowerCase("pl-PL");
      for (const word of words) if (searchable.includes(word)) score += Math.min(3, Math.max(1, word.length / 5));
      return { row, score };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 6)
    .map(({ row }) => `Fakt: ${row.title}\nZakres: ${row.applies_to.join(", ")}\nKiedy stosować: ${row.applies_when || "ogólnie"}\nWażne do: ${row.valid_until || "bez terminu"}\nTreść: ${row.content}`);
}
