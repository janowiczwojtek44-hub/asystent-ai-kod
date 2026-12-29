import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { loadShellStatus } from "@/app/shell/status";
import { appUrl } from "@/lib/app-url.mjs";
import { queueMessages, queueRow } from "@/lib/booking/notify";
import { isReminderTime, trialEndingEmail, type EndingTrial } from "@/lib/plans/trial-reminder.mjs";

/** Takt co minutę: kto za trzy dni kończy próbę, dostaje jeden e-mail. Baza oznacza próbę od razu, więc dwa takty nie wyślą go podwójnie. */
export async function runTrialReminders(service: SupabaseClient, now = new Date(), limit = 4) {
  if (!isReminderTime(now)) return { claimed: 0, queued: 0 };
  const { data, error } = await service.rpc("claim_trial_reminders", { batch_size: limit });
  if (error) throw new Error("trial_reminders_unavailable");
  const claimed = (Array.isArray(data) ? data : []) as EndingTrial[];
  const groups = await Promise.all(claimed.map(async trial => {
    if (!trial.actor || !trial.channel || !trial.to) return [];
    // Liczba czekających wiadomości to dodatek. Bez niej przypomnienie i tak wychodzi.
    const waiting = (await loadShellStatus(service, trial.organization_id, { inbox: true, calendar: false, social: false }, now).catch(() => null))?.inbox;
    return [queueRow({ organization_id: trial.organization_id, actor: trial.actor, channel: trial.channel }, null, trial.to!, trialEndingEmail(trial, { waiting, plansUrl: `${appUrl()}/plans` }), now, "notice")];
  }));
  const { queued, retry } = await queueMessages(service, groups);
  // Zapis do kolejki się nie udał: zdejmujemy oznaczenie, żeby za godzinę spróbować jeszcze raz.
  if (retry.length) await service.from("system_admin_package_assignments").update({ reminded_at: null }).in("assignment_id", retry.map(index => claimed[index].assignment_id));
  return { claimed: claimed.length, queued };
}
