import { redirect } from "next/navigation";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import VisitsWorkspace from "@/app/calendar/visits-workspace";
import AppShell from "@/app/app-shell";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import { loadBookingConfig, loadEarlyQueue, loadVisitInbox, loadVisits } from "@/lib/booking/server";
import { dayKey, dayRange, isDay, weekStart } from "@/lib/booking/time.mjs";

export const metadata = { title: "Kalendarz" };
type Search = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) || "";

export default async function CalendarPage({ searchParams }: Search) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const query = await searchParams, supabase = (await createClient())!, now = new Date(), today = dayKey(now), asked = one(query.dzien), day = isDay(asked) ? asked : today;
  const config = await loadBookingConfig(supabase, context.organizationId), stays = config.settings?.mode === "stays", from = weekStart(day), days = stays ? 35 : 14, range = dayRange(from, days);
  // Pierwszy ekran ma być gotowy od razu; błąd odczytu nie blokuje strony, bo widok sam ponowi próbę.
  const [visits, inbox, queue, social] = config.settings ? await Promise.all([loadVisits(supabase, context.organizationId, { from: range.start, to: range.end }).catch(() => []), loadVisitInbox(supabase, context.organizationId, now).catch(() => []), loadEarlyQueue(supabase, context.organizationId, now).catch(() => []), supabase.rpc("my_feature_access", { target_organization_id: context.organizationId, features: ["social_publish"] })]) : [[], [], [], null];
  return <AppShell {...context} activePath="/calendar">
    <div className="content module-page cal-page">
      <h1 className="sr-only">Kalendarz</h1>
      <VisitsWorkspace config={config} page={{ visits, inbox, queue, busy: [] }} from={from} days={days} today={day} nowIso={now.toISOString()} canManage={["owner", "admin"].includes(context.role || "")} organizationId={context.organizationId} tab={one(query.zakladka)} openId={/^[0-9a-f-]{36}$/i.test(one(query.wizyta)) ? one(query.wizyta) : ""} startNew={one(query.nowa) === "1"} startShare={one(query.pokaz) === "terminy"} canPost={(social?.data as Record<string, boolean> | null)?.social_publish === true} />
    </div>
  </AppShell>;
}
