import "server-only";
import { isSystemAdministrator } from "@/lib/admin/feature-access";
import { MISSING_KNOWLEDGE_CODE } from "@/lib/inbox/channels";
import { dailyQuestion } from "@/lib/knowledge/daily.mjs";
import { loadGaps } from "@/lib/knowledge/gaps-server";
import { createServiceClient } from "@/lib/supabase/service";
import { getSession } from "@/lib/supabase/session";
import { ACTIONABLE_CASES_FILTER } from "@/lib/today/plan.mjs";
import type { DayOverview } from "@/lib/today/day.mjs";
import type { DayOpening } from "@/lib/booking/openings.mjs";
import { loadRecentTimeSaved } from "@/lib/time-saved-week";
import { dayKey, dayRange } from "@/lib/booking/time.mjs";

/** Ile najnowszych otwartych wiadomości liczymy do licznika „czeka w Skrzynce”. */
const WAITING_WINDOW = 500;
/** Części aplikacji, o których mówi Start. Czego nie ma w planie, do tego nie zachęcamy krokami ani przyciskami. */
const START_FEATURES = ["gmail", "google_calendar", "social_publish", "ai_generation"] as const;
type Row = Record<string, unknown>;
export type Integration = { provider: string; provider_account_name: string | null; connection_status: string; connected_at: string | null; selected_meta_page_id: string | null; last_synced_at: string | null };
export type Upcoming = { id: string; body: string; platform: string; scheduled_at: string };

/**
 * Dane ekranu Start czytane sesją użytkownika, więc o widoczności decyduje RLS.
 * Wszystko pochodzi z zapisanych wierszy — bez zapytań do AI i bez kosztów.
 */
export async function loadStart(organizationId: string, now: Date, { askToday = false } = {}) {
  const { supabase, user } = await getSession();
  if (!supabase) return null;
  const service = createServiceClient();
  const daysAgo = (days: number) => new Date(now.getTime() - days * 86400000).toISOString();
  const open = () => supabase.from("inbox_cases").select("id,sender,subject,summary,channel,source_thread_id,status,reply_status,last_error_code,priority,received_at,updated_at,category_keys,important_reason,in_review,needs_reply,needs_ai_reply")
    .eq("organization_id", organizationId).neq("status", "resolved").not("reply_status", "in", "(sent,approved)");
  const [cases, waiting, scheduled, posts, upcoming, quotes, integrations, automation, knowledge, day, saved, features, owner, reviews, openings, gaps] = await Promise.all([
    // Tylko sprawy, które czekają na właściciela, najnowsze najpierw — stare powiadomienia nie wypchną dzisiejszych.
    open().or(ACTIONABLE_CASES_FILTER).order("received_at", { ascending: false, nullsFirst: false }).limit(150),
    supabase.from("inbox_cases").select("id,channel,sender,subject,source_thread_id,received_at,category_keys,status,reply_status,last_error_code,priority,in_review,needs_reply,needs_ai_reply")
      .eq("organization_id", organizationId).neq("status", "resolved").not("reply_status", "in", "(sent,approved)")
      .order("received_at", { ascending: false, nullsFirst: false }).limit(WAITING_WINDOW),
    supabase.from("scheduled_messages").select("id,case_id,recipient,status,send_at,updated_at,kind,visit_id").eq("organization_id", organizationId).eq("status", "failed")
      .gte("updated_at", daysAgo(14)).order("updated_at", { ascending: false }).limit(20),
    supabase.from("social_posts").select("id,body,platform,status,updated_at,created_at").eq("organization_id", organizationId).in("status", ["failed", "pending_approval"]).limit(60),
    supabase.from("social_posts").select("id,body,platform,scheduled_at").eq("organization_id", organizationId).in("status", ["scheduled", "approved", "publishing"])
      .gte("scheduled_at", now.toISOString()).order("scheduled_at", { ascending: true }).limit(3),
    // Przyjęte oferty z ostatnich dwóch tygodni: lista zostawia te bez umówionego terminu.
    supabase.from("quotes").select("id,status,customer_name,service_name,created_at,opened_at,responded_at,visits(id)").eq("organization_id", organizationId)
      .or(`status.in.(do_zatwierdzenia,wymaga_recznej_wyceny,otwarta),and(status.eq.zaakceptowana,responded_at.gte.${daysAgo(14)})`).limit(60),
    supabase.from("organization_integrations").select("provider,provider_account_name,connection_status,connected_at,selected_meta_page_id,last_synced_at").eq("organization_id", organizationId),
    supabase.from("organization_automation_settings").select("enabled,interval_minutes,last_run_at").eq("organization_id", organizationId).eq("automation_key", "gmail_monitor").maybeSingle(),
    supabase.from("organization_ai_knowledge").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).is("archived_at", null).eq("is_active", true),
    supabase.rpc("day_overview", { target_organization_id: organizationId, target_day: dayKey(now) }),
    loadRecentTimeSaved(supabase, organizationId, now).catch(() => null),
    supabase.rpc("my_feature_access", { target_organization_id: organizationId, features: [...START_FEATURES] }),
    isSystemAdministrator(user?.id || "", service),
    supabase.from("mailbox_reviews").select("channel,status,people,waiting,listed").eq("organization_id", organizationId),
    // Zwolnione terminy: te, które właśnie szukają chętnych, i te, które się dziś zapełniły.
    supabase.from("visit_openings").select("visit_id,taken_visit_id,cause,status,offered,taken_at,recovered_gr").eq("organization_id", organizationId)
      .or(`status.in.(new,offered),taken_at.gte.${dayRange(dayKey(now), 1).start}`).order("created_at").limit(50),
    // Pytania klientów z dwóch miesięcy, na które asystent nie znał odpowiedzi: jedno z nich zadamy dziś właścicielowi.
    askToday ? loadGaps(supabase, organizationId, { openOnly: true, from: daysAgo(60), limit: 200 }).catch(() => []) : Promise.resolve([]),
  ]);
  const waitingRows = (waiting.data || []) as Row[];
  // Bez odpowiedzi z bazy pokazujemy wszystko: o dostępie i tak decyduje baza przy każdej czynności.
  const access = owner || features.error ? null : features.data as Record<string, boolean> | null;
  return {
    cases: (cases.data || []) as Row[], waiting: waitingRows, waitingFull: waitingRows.length >= WAITING_WINDOW, scheduled: (scheduled.data || []) as Row[], posts: (posts.data || []) as Row[], upcoming: (upcoming.data || []) as Upcoming[],
    quotes: (quotes.data || []) as Row[], integrations: (integrations.data || []) as Integration[],
    automation: automation.data as { enabled: boolean; interval_minutes: number; last_run_at: string | null } | null,
    question: dailyQuestion(gaps, new Set([...cases.data || [], ...waitingRows].filter(row => row.last_error_code === MISSING_KNOWLEDGE_CODE).map(row => String(row.id)))),
    reviews: reviews.data || [], knowledgeFacts: knowledge.count || 0,
    day: day.data ? { ...day.data as DayOverview, openings: ((openings.data || []) as Row[]).map(row => ({ visitId: row.visit_id, takenVisitId: row.taken_visit_id, cause: row.cause, status: row.status, offered: row.offered, takenBy: null, takenAt: row.taken_at, recoveredGr: row.recovered_gr }) as DayOpening) } : null, saved,
    plan: Object.fromEntries(START_FEATURES.map(key => [key, !access || access[key] === true])) as Record<typeof START_FEATURES[number], boolean>,
    // Każde zapytanie, które się nie udało, oznacza, że lista może być niepełna — mówimy o tym zamiast milczeć.
    degraded: [cases, waiting, scheduled, posts, upcoming, quotes, integrations, automation, knowledge, day, reviews].some(result => Boolean(result.error)),
  };
}

export type StartData = NonNullable<Awaited<ReturnType<typeof loadStart>>>;
