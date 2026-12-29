import { redirect } from "next/navigation";
import DataError from "@/app/data-error";
import { NIGHT } from "@/app/landing/night-screen";
import OnboardingWizard from "@/app/onboarding/wizard";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import type { TrialStatus } from "@/app/plans/trial-card";
import { hasCustomerFeatureAccess } from "@/lib/admin/feature-access";
import type { HoursRow } from "@/lib/booking/slots.mjs";
import { getSession, getSessionMembership, isPaused } from "@/lib/supabase/session";

export const metadata = { title: "Pierwsze kroki" };
const FIELDS = ["business_name", "industry", "description", "offerings", "prices", "additional_info", "address", "phone", "business_email", "website_url"] as const;

export default async function OnboardingPage() {
  const { supabase, user } = await getSession();
  if (!supabase || !user) return redirect("/");
  const [paused, membershipResult] = await Promise.all([isPaused(), getSessionMembership()]);
  if (paused) return redirect("/maintenance");
  if (!membershipResult) return redirect("/");
  if (membershipResult.kind === "ambiguous") return <OrganizationSelectionRequired />;
  if (membershipResult.kind !== "single") return redirect("/");
  const { organization_id: organizationId, role } = membershipResult.membership;
  if (!["owner", "admin"].includes(role)) return <DataError signOut title="Firma nie jest jeszcze gotowa" message="Pierwsze ustawienia kończy właściciel lub administrator firmy. Gdy to zrobi, wszystko pojawi się tutaj." />;

  const [profile, hours, trial, calendar] = await Promise.all([
    supabase.from("business_profiles").select(FIELDS.join(",")).eq("organization_id", organizationId).maybeSingle<Record<string, string | null>>(),
    supabase.from("business_hours").select("weekday,is_open,opens_at,closes_at").eq("organization_id", organizationId).order("weekday"),
    supabase.rpc("get_free_trial_status"),
    hasCustomerFeatureAccess(supabase, user.id, organizationId, "google_calendar"),
  ]);
  if (profile.error || hours.error) return <DataError signOut message="Nie udało się wczytać danych firmy. Spróbuj ponownie za chwilę." />;
  if (profile.data?.business_name?.trim()) return redirect("/");
  const initial = Object.fromEntries(FIELDS.map(field => [field, profile.data?.[field] || ""])) as Record<typeof FIELDS[number], string>;
  return <OnboardingWizard initial={initial} savedHours={hours.data.length ? hours.data as HoursRow[] : null} trial={(trial.data as TrialStatus | null)?.status === "available"} calendar={calendar} accountEmail={user.email || ""} sky={NIGHT} />;
}
