import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { mustSave } from "@/lib/outage";

export type StoredMail = { id: string; last_analyzed_at: string | null };

/**
 * Zapisuje nowe maile jednym poleceniem i oddaje te, których jeszcze nie było. Gdy baza odrzuci paczkę z powodu danych w jednym mailu,
 * pozostałe zapisujemy osobno, a tamten pomijamy. Inaczej wracałby przy każdym sprawdzeniu i zatrzymywał wszystkie następne.
 * null: baza nie odpowiada, więc spróbujemy przy następnym sprawdzeniu.
 */
export async function storeMail(service: SupabaseClient, rows: Array<Record<string, unknown>>): Promise<StoredMail[] | null> {
  const save = async (batch: typeof rows): Promise<StoredMail[]> => {
    const saved = await service.from("inbox_cases").upsert(batch, { onConflict: "organization_id,channel,source_message_id", ignoreDuplicates: true }).select("id,last_analyzed_at");
    if (mustSave(saved)) return (saved.data || []) as StoredMail[];
    if (batch.length === 1) { console.error("Mail rejected by the database", { organizationId: batch[0].organization_id, code: saved.error?.code }); return []; }
    return (await Promise.all(batch.map(row => save([row])))).flat();
  };
  try { return rows.length ? await save(rows) : []; }
  catch { return null; }
}
