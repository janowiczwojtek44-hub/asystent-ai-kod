import "server-only";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { isAppNotification } from "@/lib/inbox/automated.mjs";
import { mailDate } from "@/lib/inbox/mail-text.mjs";
import { getGmailMessage, GmailApiError, listGmailMessageIds } from "@/lib/integrations/gmail-api.mjs";
import { gmailSearchAfter, isGmailDisconnected, planGmailFetch } from "@/lib/automation/gmail-cursor.mjs";
import { getGmailAutomationAccess } from "@/lib/integrations/gmail-server";
import { createServiceClient } from "@/lib/supabase/service";
import { isSystemAdministrator } from "@/lib/admin/feature-access";
export type GmailAutomationJob = {
  run_id: string; organization_id: string; automation_key: "gmail_monitor"; mode: "monitor" | "prepare";
  interval_minutes: number; timezone: string; weekdays: number[]; active_start: string; active_end: string;
  quiet_hours_enabled: boolean; quiet_start: string; quiet_end: string; ai_provider_consent: boolean; ai_cost_consent: boolean;
  automation_consent: boolean; scheduled_for: string;
};
export async function processGmailAutomation(job: GmailAutomationJob) {
  const service = createServiceClient();
  if (!service) return { status: "failed" as const, errorCode: "automation_database_unavailable", itemsFound: 0, itemsProcessed: 0 };
  const { data: member, error: memberError } = await service.from("organization_members").select("user_id")
    .eq("organization_id", job.organization_id).in("role", ["owner", "admin"]).order("created_at").limit(1).maybeSingle();
  if (memberError || !member?.user_id) return { status: "failed" as const, errorCode: "organization_admin_missing", itemsFound: 0, itemsProcessed: 0 };
  const { data: feature, error: featureError } = await service.rpc("system_admin_resolve_feature_access", { target_organization_id: job.organization_id, target_user_id: member.user_id, feature: "gmail" });
  if ((featureError || feature !== true) && !await isSystemAdministrator(member.user_id, service)) return { status: "skipped" as const, errorCode: "gmail_feature_disabled", itemsFound: 0, itemsProcessed: 0 };
  const auth = await getGmailAutomationAccess(job.organization_id, member.user_id);
  // Wygasłe lub odłączone konto: pomijamy po cichu, aż ktoś połączy je ponownie (komunikat widać w Integracjach).
  if (!auth.ok) return { status: isGmailDisconnected(auth.code) ? "skipped" as const : "failed" as const, errorCode: auth.code, itemsFound: 0, itemsProcessed: 0 };
  const startedAt = new Date().toISOString();
  const { data: integration } = await service.from("organization_integrations").select("last_synced_at")
    .eq("organization_id", job.organization_id).eq("provider", "google_gmail").maybeSingle();
  const afterSeconds = gmailSearchAfter({ cursor: integration?.last_synced_at || null, scheduledFor: job.scheduled_for, intervalMinutes: job.interval_minutes });
  const query = `in:inbox -category:promotions -category:social after:${afterSeconds}`;
  try {
    const { ids, truncated } = await listGmailMessageIds(auth.accessToken, { query });
    const exclusions = await loadExclusions(service, job.organization_id);
    if (exclusions === null) return { status: "failed" as const, errorCode: "inbox_exclusions_unavailable", itemsFound: ids.length, itemsProcessed: 0 };
    const { data: knownRows, error: knownError } = ids.length
      ? await service.from("inbox_cases").select("source_message_id").eq("organization_id", job.organization_id).eq("channel", "gmail").in("source_message_id", ids)
      : { data: [] as { source_message_id: string }[], error: null };
    if (knownError) return { status: "failed" as const, errorCode: "gmail_dedupe_lookup_failed", itemsFound: ids.length, itemsProcessed: 0 };
    const { batch, complete } = planGmailFetch({ ids, known: (knownRows || []).map(row => row.source_message_id), truncated });
    let processed = 0;
    for (const id of batch) {
      const message = await getGmailMessage(auth.accessToken, id, { own: auth.email });
      if (matchesExclusion(message.from, exclusions) || isAppNotification(message.body)) continue;
      const { data: inserted, error } = await service.from("inbox_cases").upsert({
        organization_id: job.organization_id, channel: "gmail", source_message_id: message.id, source_thread_id: message.threadId,
        source_account_id: auth.email.slice(0, 100), sender: message.from, received_at: mailDate(message.date),
        subject: message.subject, message_body: message.body.slice(0, 20000), status: "new", priority: 0,
      }, { onConflict: "organization_id,channel,source_message_id", ignoreDuplicates: true }).select("id").maybeSingle();
      if (error) return { status: "failed" as const, errorCode: "gmail_case_store_failed", itemsFound: ids.length, itemsProcessed: processed };
      if (!inserted?.id) continue;
      await service.from("inbox_case_history").insert({ organization_id: job.organization_id, case_id: inserted.id, actor_user_id: member.user_id, event_type: "received", details: { automated: true } });
      processed++;
      // AI processing (the channel mode) runs later, one message per scheduler tick,
      // to stay within the outbound request limit per invocation.
    }
    // Kursor przesuwamy dopiero, gdy pobraliśmy wszystko z tego okna — reszta zostanie na następny takt.
    if (complete) await service.from("organization_integrations").update({ last_synced_at: startedAt })
      .eq("organization_id", job.organization_id).eq("provider", "google_gmail");
    return { status: "succeeded" as const, errorCode: null, itemsFound: ids.length, itemsProcessed: processed };
  } catch (error) {
    const e = error instanceof GmailApiError ? error.code : "gmail_sync_failed";
    return { status: "failed" as const, errorCode: e.slice(0, 80), itemsFound: 0, itemsProcessed: 0 };
  }
}
