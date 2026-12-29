import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import AppIcon from "@/app/app-icon";
import BrandMark from "@/app/brand-mark";
import { helpMailto, SUPPORT_EMAIL } from "@/lib/support-contact";
import BrandName from "@/app/brand-name";

type Profile = { business_name: string | null };
type MembershipChoice = { organization_id: string; role: string; organizations: { name: string; business_profiles: Profile | Profile[] | null } | null };
/** Nazwa z profilu firmy; sama organizacja po rejestracji nazywa się „Moja firma”. */
const companyName = ({ organizations: company }: MembershipChoice) => [company?.business_profiles].flat()[0]?.business_name?.trim() || company?.name || "Firma bez nazwy";
const ROLES: Record<string, string> = { owner: "Właściciel", admin: "Administrator", member: "Pracownik" };

export default async function OrganizationSelectionRequired() {
  const supabase = await createClient();
  const { data: { user } } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  const { data, error } = supabase && user
    ? await supabase.from("organization_members").select("organization_id,role,organizations(name,business_profiles(business_name))").eq("user_id", user.id)
    : { data: null, error: null };
  if (error) console.error("Company list failed", { code: error.code });
  const choices = (data || []) as unknown as MembershipChoice[];
  return <main className="config-screen">
    <section className="config-card">
      <Link className="brand centered" href="/"><BrandMark /><BrandName /></Link>
      <h1>Wybierz firmę</h1>
      <p>{choices.length > 1 ? "Masz dostęp do kilku firm. Możesz je później przełączać w menu." : "Otwórz firmę, w której chcesz pracować."}</p>
      <div className="organization-choice-list">
        {choices.map(choice => <form action="/api/organization/select" method="post" key={choice.organization_id}>
          <input type="hidden" name="organization_id" value={choice.organization_id} />
          <button type="submit"><span><strong>{companyName(choice)}</strong><small>{ROLES[choice.role] || "Pracownik"}</small></span><AppIcon name="arrow-right-01" size={18} /></button>
        </form>)}
      </div>
      {!choices.length && <p role="alert">{error ? "Nie udało się wczytać listy firm. Spróbuj ponownie za chwilę." : "To konto nie jest przypisane do żadnej firmy."} Pomoc: <a className="text-link" href={helpMailto()}>{SUPPORT_EMAIL}</a></p>}
      <form action="/auth/signout" method="post"><button className="secondary-button" type="submit">Wyloguj się</button></form>
    </section>
  </main>;
}
