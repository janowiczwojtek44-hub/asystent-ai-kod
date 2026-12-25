import type { SupabaseClient } from "@supabase/supabase-js";
import { dayKey } from "@/lib/booking/time.mjs";
import { statsPeriod } from "@/lib/stats/period.mjs";
import { estimateTimeSaved, type TimeSavedCounts } from "@/lib/time-saved";

export type JsonObject = Record<string, unknown>;
const number = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; };

/**
 * Zaoszczędzony czas w wybranym okresie. Liczony tylko z zapisanych działań asystenta,
 * tak samo w Statystykach i na ekranie Start.
 */
export async function loadTimeSaved(supabase: SupabaseClient, organizationId: string, from: string, to: string) {
  const [work, analytics] = await Promise.all([
    supabase.rpc("assistant_work", { target_organization_id: organizationId, from_at: from, to_at: to }),
    supabase.rpc("get_organization_analytics", { target_organization_id: organizationId, range_start: from, range_end: to, target_platform: null, target_feature: null }),
  ]);
  const counts = (work.data || {}) as TimeSavedCounts;
  const ai = ((analytics.data as JsonObject | null)?.ai || {}) as JsonObject;
  const features = Array.isArray(ai.by_feature) ? ai.by_feature as JsonObject[] : [];
  // Liczymy tylko udane wywołania AI: część zapytań mogła się nie powieść.
  const succeededShare = number(ai.requests) > 0 ? number(ai.succeeded) / number(ai.requests) : 0;
  const featureCounts = Object.fromEntries(features.map(item => [String(item.feature), Math.round(number(item.requests) * succeededShare)]));
  return { ...estimateTimeSaved({ ...featureCounts, ...counts }), counts, analytics: analytics.data as JsonObject | null, failed: Boolean(work.error || analytics.error) };
}

/** Ekran Start: ten tydzień, a dopóki jest pusty (na przykład w poniedziałek rano), cały miesiąc. */
export async function loadRecentTimeSaved(supabase: SupabaseClient, organizationId: string, now = new Date()) {
  const load = async (kind: "tydzien" | "miesiac") => {
    const period = statsPeriod({ kind, now, today: dayKey(now) });
    return { ...(await loadTimeSaved(supabase, organizationId, period.start, period.end)), kind, sentence: period.sentence };
  };
  const week = await load("tydzien");
  if (week.minutes > 0 || week.failed) return week;
  const month = await load("miesiac");
  return month.minutes > 0 ? month : week;
}
