import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { appUrl } from "@/lib/app-url.mjs";
import { queueMessages, queueRow } from "@/lib/booking/notify";
import { isReportTime, weeklyEmail, type WeeklyReport } from "@/lib/stats/weekly.mjs";

/**
 * Takt co minutę: raport z zeszłego tygodnia w poniedziałek rano, po kilka firm naraz.
 * Baza oznacza firmę jednym zapytaniem razem z liczbami, więc dwa takty nie wyślą raportu podwójnie. Tydzień bez żadnych zdarzeń mija bez maila.
 */
export async function runWeeklyReports(service: SupabaseClient, now = new Date(), limit = 4) {
  if (!isReportTime(now)) return { claimed: 0, queued: 0 };
  const { data, error } = await service.rpc("claim_weekly_reports", { batch_size: limit });
  if (error) throw new Error("weekly_reports_unavailable");
  const claimed = (Array.isArray(data) ? data : []) as WeeklyReport[];
  const groups = claimed.map(report => {
    if (!report.actor || !report.channel || !report.to) return [];
    // Błąd w jednym raporcie nie może zatrzymać pozostałych.
    try { const email = weeklyEmail(report, { statsUrl: `${appUrl()}/statistics?okres=tydzien&dzien=${report.from}` }); return email ? [queueRow({ organization_id: report.organization_id, actor: report.actor, channel: report.channel }, null, report.to, email, now, "notice")] : []; }
    catch { console.error("Weekly report skipped", { organizationId: report.organization_id }); return []; }
  });
  const { queued, retry } = await queueMessages(service, groups);
  // Zapis do kolejki się nie udał: zdejmujemy oznaczenie, żeby następny takt spróbował jeszcze raz.
  if (retry.length) await service.from("business_profiles").update({ weekly_report_on: null }).in("organization_id", retry.map(index => claimed[index].organization_id));
  return { claimed: claimed.length, queued };
}
