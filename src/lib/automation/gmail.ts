import "server-only";
import { loadExclusions } from "@/lib/inbox/exclusions-server";
import { matchesExclusion } from "@/lib/inbox/exclusions.mjs";
import { isAppNotification } from "@/lib/inbox/automated.mjs";
import { closeOutside, openMail } from "@/lib/inbox/outside-server";
import { mailDate } from "@/lib/inbox/mail-text.mjs";
import { getGmailMessage, GmailApiError, listGmailMessageIds, listGmailSent } from "@/lib/integrations/gmail-api.mjs";
import { GMAIL_FETCH_PER_RUN, gmailSearchAfter, isGmailDisconnected, nextGmailCursor, planGmailFetch } from "@/lib/automation/gmail-cursor.mjs";
import { getGmailAutomationAccess } from "@/lib/integrations/gmail-server";
import { createServiceClient } from "@/lib/supabase/service";
import { collectsInbox } from "@/lib/admin/feature-access";
import { storeMail } from "@/lib/inbox/store";
export type GmailAutomationJob = {
  run_id: string; organization_id: string; automation_key: "gmail_monitor"; mode: "monitor" | "prepare";
  interval_minutes: number; timezone: string; weekdays: number[]; active_start: string; active_end: string;
  quiet_hours_enabled: boolean; quiet_start: string; quiet_end: string; ai_provider_consent: boolean; ai_cost_consent: boolean;
  automation_consent: boolean; scheduled_for: string;
};
/** `maxMails`: ile treści pobrać teraz (limit zapytań Workera). Reszta czeka na następny raz. */
export async function processGmailAutomation(job: GmailAutomationJob, { maxMails = GMAIL_FETCH_PER_RUN } = {}) {
  const service = createServiceClient();
  if (!service) return { status: "failed" as const, errorCode: "automation_database_unavailable", itemsFound: 0, itemsProcessed: 0 };
  const { data: member, error: memberError } = await service.from("organization_members").select("user_id")
    .eq("organization_id", job.organization_id).in("role", ["owner", "admin"]).order("created_at").limit(1).maybeSingle();
  if (memberError || !member?.user_id) return { status: "failed" as const, errorCode: "organization_admin_missing", itemsFound: 0, itemsProcessed: 0 };
  if (!await collectsInbox(service, job.organization_id)) return { status: "skipped" as const, errorCode: "gmail_feature_disabled", itemsFound: 0, itemsProcessed: 0 };
  const auth = await getGmailAutomationAccess(job.organization_id, member.user_id, null);
  // Wygasłe lub odłączone konto: pomijamy po cichu, aż ktoś połączy je ponownie (komunikat widać w Integracjach).
  if (!auth.ok) return { status: isGmailDisconnected(auth.code) ? "skipped" as const : "failed" as const, errorCode: auth.code, itemsFound: 0, itemsProcessed: 0 };
  const startedAt = new Date().toISOString();
  const { data: integration, error: cursorError } = await service.from("organization_integrations").select("last_synced_at")
    .eq("organization_id", job.organization_id).eq("provider", "google_gmail").maybeSingle();
  // Bez kursora szukalibyśmy tylko w ostatnim odstępie, a potem przesunęli go do przodu: starsze maile by przepadły.
  if (cursorError) return { status: "failed" as const, errorCode: "automation_database_unavailable", itemsFound: 0, itemsProcessed: 0 };
  const afterSeconds = gmailSearchAfter({ cursor: integration?.last_synced_at || null, scheduledFor: job.scheduled_for, intervalMinutes: job.interval_minutes });
  const query = `in:inbox -category:promotions -category:social after:${afterSeconds}`;
  try {
    // Zwykle do teraz. Gdy po dłuższej przerwie maili jest więcej, niż mieści jedna lista, bierzemy starszą połowę okresu: lista zaczyna się
    // od najnowszych, więc inaczej najstarsze nigdy by się na niej nie znalazły.
    let until = startedAt, page = await listGmailMessageIds(auth.accessToken, { query, pageSize: 250, maxPages: 1 });
    for (let halves = 0; page.truncated && halves < 6; halves += 1) {
      const middle = Math.floor((afterSeconds + Date.parse(until) / 1000) / 2);
      until = new Date(middle * 1000).toISOString();
      page = await listGmailMessageIds(auth.accessToken, { query: `${query} before:${middle}`, pageSize: 250, maxPages: 1 });
    }
    const { ids, truncated } = page;
    const exclusions = await loadExclusions(service, job.organization_id);
    if (exclusions === null) return { status: "failed" as const, errorCode: "inbox_exclusions_unavailable", itemsFound: ids.length, itemsProcessed: 0 };
    const { data: knownRows, error: knownError } = ids.length
      ? await service.from("inbox_cases").select("source_message_id").eq("organization_id", job.organization_id).eq("channel", "gmail").in("source_message_id", ids)
      : { data: [] as { source_message_id: string }[], error: null };
    if (knownError) return { status: "failed" as const, errorCode: "gmail_dedupe_lookup_failed", itemsFound: ids.length, itemsProcessed: 0 };
    const { batch, complete } = planGmailFetch({ ids, known: (knownRows || []).map(row => row.source_message_id), truncated, limit: Math.min(maxMails, GMAIL_FETCH_PER_RUN) });
    // AI processing (the channel mode) runs later, one message per scheduler tick,
    // to stay within the outbound request limit per invocation.
    const rows: Array<Record<string, unknown>> = [];
    let lastAt = 0;
    for (const id of batch) {
      // Mail skasowany w tej chwili albo taki, którego Google nie wydaje: pomijamy go, bo zatrzymałby wszystkie następne.
      const message = await getGmailMessage(auth.accessToken, id, { own: auth.email }).catch(error => { if (error instanceof GmailApiError && error.code === "provider_rejected") return null; throw error; });
      if (!message) continue;
      lastAt = Math.max(lastAt, message.arrivedAt);
      if (matchesExclusion(message.from, exclusions) || isAppNotification(message.body)) continue;
      rows.push({
        organization_id: job.organization_id, channel: "gmail", source_message_id: message.id, source_thread_id: message.threadId,
        source_account_id: auth.email.slice(0, 100), sender: message.from, received_at: mailDate(message.date),
        subject: message.subject, message_body: message.body.slice(0, 20000), status: "new", priority: 0,
      });
    }
    const stored = await storeMail(service, rows);
    if (!stored) return { status: "failed" as const, errorCode: "gmail_case_store_failed", itemsFound: ids.length, itemsProcessed: 0 };
    if (stored.length) await service.from("inbox_case_history").insert(stored.map(({ id }) => ({ organization_id: job.organization_id, case_id: id, actor_user_id: member.user_id, event_type: "received", details: { automated: true } })));
    // Na otwarte rozmowy ktoś mógł w międzyczasie odpisać z telefonu. To dodatek: jego błąd nie psuje pobierania poczty.
    const open = await openMail(service, job.organization_id), threads = new Set(open.map(item => item.source_thread_id || "").filter(Boolean));
    const sent = threads.size ? await listGmailSent(auth.accessToken, { sinceDays: 2, threads }).catch(() => null) : null;
    if (sent?.length) await closeOutside(service, job.organization_id, open, sent);
    const cursor = nextGmailCursor({ complete, startedAt: until, cursor: integration?.last_synced_at || null, lastAt: truncated ? 0 : lastAt });
    if (cursor) await service.from("organization_integrations").update({ last_synced_at: cursor })
      .eq("organization_id", job.organization_id).eq("provider", "google_gmail");
    return { status: "succeeded" as const, errorCode: null, itemsFound: ids.length, itemsProcessed: stored.length, read: batch.length };
  } catch (error) {
    const e = error instanceof GmailApiError ? error.code : "gmail_sync_failed";
    return { status: "failed" as const, errorCode: e.slice(0, 80), itemsFound: 0, itemsProcessed: 0 };
  }
}
