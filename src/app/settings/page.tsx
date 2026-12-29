import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import AccountSecurityForm from "@/app/settings/security-form";
import AccountEmailForm from "@/app/settings/email-form";
import { getSession, getSessionMembership, isPaused } from "@/lib/supabase/session";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import DataError from "@/app/data-error";
import Part from "@/app/ui/part";

export const metadata = { title: "Konto" };

export default async function SettingsPage() {
  const { supabase, user } = await getSession();
  if (!supabase || !user) return redirect("/");
  const [paused, membershipResult] = await Promise.all([isPaused(), getSessionMembership()]);
  if (paused) return redirect("/maintenance");
  if (!membershipResult) return redirect("/");
  if (membershipResult.kind === "ambiguous") return <OrganizationSelectionRequired />;
  if (membershipResult.kind !== "single") return redirect("/");
  const { data: profile, error: profileError } = await supabase
    .from("business_profiles")
    .select("business_name, industry")
    .eq("organization_id", membershipResult.membership.organization_id)
    .maybeSingle();
  if (profileError) return <DataError message="Nie udało się wczytać danych konta. Spróbuj ponownie za chwilę." />;
  if (!profile?.business_name?.trim()) return redirect("/onboarding");

  return <AppShell
    userEmail={user.email || ""}
    businessName={profile.business_name}
    industry={profile.industry || ""}
    activePath="/settings"
  >
    <div className="content module-page"><h1 className="sr-only">Konto</h1><div className="ws">
      <div className="ws-card">
        <Part id="email" title="Adres e-mail" lead="Do logowania i powiadomień.">
          <p className="ws-text">Teraz logujesz się adresem <strong className="account-email">{user.email}</strong>.</p>
          <AccountEmailForm currentEmail={user.email || ""} />
        </Part>
        <Part id="haslo" title="Hasło" lead="Co najmniej 8 znaków."><AccountSecurityForm /></Part>
        <Part id="urzadzenie" title="To urządzenie" lead="Wyloguj się, jeśli korzysta z niego ktoś jeszcze. Asystent dalej będzie odbierał wiadomości.">
          <form action="/auth/signout" method="post"><button className="secondary-button" type="submit">Wyloguj się</button></form>
        </Part>
      </div>
    </div></div>
  </AppShell>;
}
