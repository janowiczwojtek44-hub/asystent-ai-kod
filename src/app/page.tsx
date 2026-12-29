import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Landing from "@/app/landing/landing";
import AppShell from "@/app/app-shell";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import DashboardWidgets from "@/app/dashboard-widgets";
import { loadStart } from "@/app/start-data";
import { safeNext } from "@/lib/auth/next-path.mjs";
import { dayKey } from "@/lib/booking/time.mjs";
import { DAILY_COOKIE, dailyMark } from "@/lib/knowledge/daily.mjs";
import { getSession, getSessionMembership, isPaused } from "@/lib/supabase/session";
import DataError from "@/app/data-error";
import BrandMark from "@/app/brand-mark";
import { BRAND } from "@/lib/brand.mjs";

/** Po zalogowaniu karta przeglądarki nazywa się jak ekran, a nie jak strona reklamowa. */
export async function generateMetadata(): Promise<Metadata> { return (await getSession()).user ? { title: { absolute: `Start – ${BRAND}` } } : {}; }

export default async function Home({ searchParams }: { searchParams: Promise<{ access?: string; auth?: string; next?: string }> }) {
  const { access, auth, next: wanted } = await searchParams, next = safeNext(wanted);
  const { supabase, user } = await getSession();
  if (!supabase) return <Setup />;
  if (!user) return <Landing authState={auth} accessState={access} next={next} />;
  if (auth === "login" && next) redirect(next);
  const [paused, membershipResult] = await Promise.all([isPaused(), getSessionMembership()]);
  if (paused) redirect("/maintenance");
  if (!membershipResult) return <Landing authState={auth} accessState={access} next={next} />;
  if (membershipResult.kind === "ambiguous") return <OrganizationSelectionRequired />;
  if (membershipResult.kind === "access-restricted") return <DataError signOut title="Dostęp do firmy jest wyłączony" message="Dostęp do tej firmy został wstrzymany albo wygasł. Napisz do nas, a sprawdzimy, co się stało." />;
  if (membershipResult.kind === "error") {
    console.error("Membership check failed", { stage: membershipResult.stage, code: membershipResult.code });
    return <DataError signOut message="Nie udało się sprawdzić, do której firmy należy Twoje konto. To zwykle chwilowy problem, spróbuj ponownie za minutę." />;
  }
  if (membershipResult.kind === "none") return <DataError signOut title="Konto bez firmy" message="To konto nie jest przypisane do żadnej firmy. Napisz do nas, a to naprawimy." />;
  if (membershipResult.kind !== "single") return <DataError signOut message="Nie udało się ustalić, którą firmę otworzyć. Spróbuj ponownie za chwilę." />;
  const { membership } = membershipResult, now = new Date();
  // Dane Startu ruszają razem z menu, a nie dopiero po nim.
  const manages = membership.role === "owner" || membership.role === "admin", mark = dailyMark(membership.organization_id, dayKey(now));
  const askToday = manages && (await cookies()).get(DAILY_COOKIE)?.value !== mark;
  const start = loadStart(membership.organization_id, now, { askToday }).catch(() => null);
  const { data: profile, error: profileError } = await supabase.from("business_profiles").select("business_name, industry").eq("organization_id", membership.organization_id).maybeSingle();
  if (profileError) {
    console.error("Company profile read failed", { code: profileError.code });
    return <DataError signOut message="Nie udało się wczytać profilu firmy. Twoje dane są bezpieczne, spróbuj ponownie za chwilę." />;
  }
  if (!profile?.business_name?.trim()) redirect("/onboarding");

  const businessName = profile.business_name;
  return <AppShell userEmail={user.email || ""} businessName={businessName} industry={profile.industry || ""} role={membership.role} activePath="/">
    <div className="content">
      {access === "denied" && <div className="form-message error dashboard-access-message" role="alert">Twoja rola w tej firmie nie pozwala na wykonanie tej czynności. Właściciel lub administrator może edytować profil i styl komunikacji.</div>}
      {auth === "signout-error" && <div className="form-message error" role="alert">Nie udało się zakończyć sesji. Spróbuj ponownie.</div>}
      <DashboardWidgets start={start} now={now} businessName={businessName} role={membership.role} mark={mark} />
    </div>
  </AppShell>;
}

function Setup() {
  return <main className="config-screen"><div className="config-card"><BrandMark /><div className="eyebrow">Konfiguracja projektu</div><h1>Połącz bazę danych</h1><p>Adres lub klucz Supabase jest pusty albo nadal zawiera przykład. Uzupełnij wartości projektu w <code>.env.local</code>, a następnie uruchom aplikację ponownie.</p><a className="primary-button" href="https://supabase.com/dashboard" target="_blank" rel="noreferrer">Otwórz Supabase <span>↗</span></a><small>Klucza nie wklejaj do publicznej wiadomości.</small></div></main>;
}
