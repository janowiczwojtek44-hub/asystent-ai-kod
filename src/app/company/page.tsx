import Link from "next/link";
import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import DataError from "@/app/data-error";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import LogoField from "@/app/company/logo-field";
import { CompanyWebsiteImport } from "@/app/company/website-import";
import { logoHref } from "@/lib/company/logo.mjs";
import Part from "@/app/ui/part";
import { getSession } from "@/lib/supabase/session";
import { getWorkspaceContext } from "@/lib/supabase/workspace";

export const metadata = { title: "Profil firmy" };

const DAYS = ["Poniedziałek", "Wtorek", "Środa", "Czwartek", "Piątek", "Sobota", "Niedziela"];

/** Wynik zapisu wraca w adresie jako krótki kod. */
const RESULTS: Record<string, { tone: "success" | "error"; text: string }> = {
  ok: { tone: "success", text: "Profil firmy zapisany. Asystent korzysta już z nowych danych." },
  legacy: { tone: "success", text: "Profil firmy zapisany." },
  "review-invalid": { tone: "error", text: "Profil zapisany, ale link do opinii został poprzedni: musi pochodzić z Google, np. g.page/r/…/review." },
  "review-long": { tone: "error", text: "Profil zapisany, ale link do opinii jest za długi. W wizytówce Google kliknij „Poproś o opinie” i skopiuj krótki link." },
  "review-error": { tone: "error", text: "Profil zapisany, ale link do opinii się nie zapisał. Spróbuj jeszcze raz." },
  "migration-required": { tone: "error", text: "Nic się nie zapisało. Spróbuj ponownie za chwilę, a jeśli to się powtórzy, napisz do nas." },
  forbidden: { tone: "error", text: "Profil firmy może zmieniać właściciel lub administrator." },
  invalid: { tone: "error", text: "Nic się nie zapisało. Sprawdź adres e-mail i adres strony: jeden z nich wygląda na niepełny." },
  "invalid-hours": { tone: "error", text: "Nic się nie zapisało. Godzina zamknięcia musi być późniejsza niż otwarcia." },
  error: { tone: "error", text: "Nic się nie zapisało. Spróbuj ponownie za chwilę." },
};

export default async function CompanyPage({ searchParams }: { searchParams: Promise<{ save?: string }> }) {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status === "incomplete") return redirect("/onboarding");
  if (context.status !== "ready") return redirect("/");
  const { supabase } = await getSession(), { save = "" } = await searchParams;
  const [{ data: profile, error }, { data: hours, error: hoursError }, { data: offers }] = await Promise.all([
    supabase!.from("business_profiles").select("*").eq("organization_id", context.organizationId).maybeSingle(),
    supabase!.from("business_hours").select("weekday,is_open,opens_at,closes_at").eq("organization_id", context.organizationId),
    supabase!.from("quote_settings").select("logo_url").eq("organization_id", context.organizationId).maybeSingle(),
  ]);
  // Pusty formularz po błędzie odczytu mógłby skasować dane firmy przy zapisie, więc go nie pokazujemy.
  if (error || hoursError) return <DataError message="Nie udało się wczytać profilu firmy. Twoje dane są bezpieczne, spróbuj ponownie za chwilę." />;
  if (!profile) return redirect("/onboarding");
  const result = RESULTS[save], text = (key: string) => String(profile[key] || "");

  if (!["owner", "admin"].includes(context.role)) {
    const rows: Array<[string, string]> = [["Branża", "industry"], ["Opis działalności", "description"], ["Oferta", "offerings"], ["Ceny", "prices"], ["Adres", "address"], ["Telefon", "phone"], ["E-mail", "business_email"], ["Godziny pracy", "opening_hours"]];
    return <AppShell {...context} activePath="/company"><div className="content module-page"><h1 className="sr-only">Profil firmy</h1><div className="ws">
      <div className="ws-bar"><p className="ws-lead">Te informacje zna asystent. Zmienić je może właściciel lub administrator firmy.</p></div>
      <dl className="ws-card company-readonly-list">{rows.map(([label, key]) => <div key={key}><dt>{label}</dt><dd>{text(key) || "Nie podano"}</dd></div>)}</dl>
    </div></div></AppShell>;
  }

  return <AppShell {...context} activePath="/company"><div className="content module-page"><h1 className="sr-only">Profil firmy</h1><div className="ws">
    <div className="ws-bar"><p className="ws-lead">Stąd asystent bierze fakty do odpowiedzi i postów. Im więcej konkretów, tym lepiej odpowiada.</p></div>
    {result && <div className={`form-message ${result.tone}`} role={result.tone === "error" ? "alert" : "status"}>{result.text}</div>}
    <form id="company-form" action="/company/save" method="post" className="ws-card company-form">
        <section className="ws-part company-import"><CompanyWebsiteImport formId="company-form" initialUrl={text("website_url")} /></section>
        <Part id="firma" title="Firma" lead="Kim jesteście i czym się zajmujecie. Od tego asystent zaczyna każdą odpowiedź."><div className="company-fields">
            <LogoField initial={logoHref(profile.logo_path, offers?.logo_url)} name={text("business_name")} />
            <label>Nazwa firmy<input name="business_name" required maxLength={120} defaultValue={text("business_name")} placeholder="np. Kwiaciarnia Zielony Zakątek" /></label>
            <label>Branża<input name="industry" maxLength={120} defaultValue={text("industry")} placeholder="np. Kwiaciarnia" /></label>
            <label className="is-wide">Opis działalności<textarea name="description" rows={4} maxLength={2000} defaultValue={text("description")} placeholder="Czym zajmuje się Twoja firma i dla kogo?" /></label>
        </div></Part>
        <Part id="kontakt" title="Kontakt" lead="Adres i telefon klient widzi też na stronie rezerwacji i w przypomnieniach."><div className="company-fields">
            <label>Numer telefonu<input name="phone" type="tel" autoComplete="tel" maxLength={80} defaultValue={text("phone")} placeholder="+48 000 000 000" /></label>
            <label>E-mail firmy<input name="business_email" type="email" autoComplete="email" maxLength={254} defaultValue={text("business_email")} placeholder="kontakt@firma.pl" /></label>
            <label className="is-wide">Adres<input name="address" maxLength={500} defaultValue={text("address")} placeholder="Ulica, kod pocztowy, miejscowość" /></label>
            <label>Strona internetowa<input name="website_url" type="text" inputMode="url" maxLength={500} defaultValue={text("website_url")} placeholder="twoja-firma.pl" /></label>
            <label>Dojazd i inne dane kontaktowe<textarea name="contact_details" rows={2} maxLength={2000} defaultValue={text("contact_details")} placeholder="np. wejście od podwórka, parking za budynkiem" /></label>
            <label className="is-wide">Profile społecznościowe<textarea name="social_links" rows={2} maxLength={2000} defaultValue={text("social_links")} placeholder="Linki do Facebooka, Instagrama i innych profili" /></label>
        </div></Part>
        <Part id="godziny" title="Godziny pracy" lead="Asystent podaje je klientom, a kalendarz pilnuje, żeby nikt nie zapisał się poza nimi."><div className="company-fields">
            <div className="company-hours is-wide">{DAYS.map((day, index) => {
              const saved = hours?.find(item => item.weekday === index + 1);
              return <div className="company-hours-row" key={day}>
                <label className="day-check"><input type="checkbox" name={`open_${index + 1}`} defaultChecked={saved?.is_open ?? false} /><span>{day}</span></label>
                <input type="time" aria-label={`${day}: otwarcie`} name={`opens_at_${index + 1}`} defaultValue={saved?.opens_at?.slice(0, 5) || "09:00"} />
                <span>do</span>
                <input type="time" aria-label={`${day}: zamknięcie`} name={`closes_at_${index + 1}`} defaultValue={saved?.closes_at?.slice(0, 5) || "17:00"} />
              </div>;
            })}</div>
        </div></Part>
        <Part id="oferta" title="Oferta i ceny" lead={<>Stałe ceny usług najlepiej wpisać w <Link className="text-link" href="/quotes">Cenniku</Link> albo w usługach <Link className="text-link" href="/calendar?zakladka=uslugi">Kalendarza</Link>. Tu dopisz resztę.</>}><div className="company-fields">
            <label className="is-wide">Usługi lub produkty<textarea name="offerings" rows={4} maxLength={4000} defaultValue={text("offerings")} placeholder="Co oferujesz klientom?" /></label>
            <label className="is-wide">Ceny<textarea name="prices" rows={3} maxLength={2000} defaultValue={text("prices")} placeholder="np. Bukiet od 60 zł, dostawa w mieście 20 zł" /></label>
            <label className="is-wide">Co jeszcze warto wiedzieć o ofercie<textarea name="additional_info" rows={2} maxLength={2000} defaultValue={text("additional_info")} placeholder="np. gwarancja, materiały, czas realizacji" /></label>
        </div></Part>
        <Part id="zasady" title="Zasady dla asystenta" lead="Asystent trzyma się ich w każdej odpowiedzi."><div className="company-fields">
            <label className="is-wide">Rezerwacje<textarea name="booking_info" rows={2} maxLength={2000} defaultValue={text("booking_info")} placeholder="np. Zapisy z dwudniowym wyprzedzeniem, odwołanie do 24 godzin przed" /></label>
            <label className="is-wide">Najczęstsze pytania i odpowiedzi<textarea name="faqs" rows={4} maxLength={4000} defaultValue={text("faqs")} placeholder={"Czy można płacić kartą? Tak.\nCzy jest parking? Tak, za budynkiem."} /></label>
            <label className="is-wide">Zasady obsługi klienta<textarea name="customer_service_rules" rows={2} maxLength={2000} defaultValue={text("customer_service_rules")} placeholder="np. Nie obiecujemy terminu bez potwierdzenia" /></label>
            <label className="is-wide">Styl odpowiedzi<textarea name="communication_style" rows={2} maxLength={2000} defaultValue={text("communication_style")} placeholder="np. ciepło i krótko, bez emoji" /></label>
        </div></Part>
        <Part id="opinie" title="Opinie w Google" lead="W wizytówce Google kliknij „Poproś o opinie” i skopiuj link. Potem jednym kliknięciem wstawisz go do odpowiedzi, a kalendarz może wysłać prośbę po wizycie."><div className="company-fields">
            <label className="is-wide">Link do opinii<input name="google_review_url" type="text" inputMode="url" maxLength={2000} defaultValue={text("google_review_url")} placeholder="g.page/r/…/review" /></label>
        </div></Part>
      <div className="ws-dock is-save"><p>Zapisujesz cały profil naraz. Zmiany działają od razu.</p><div><button className="primary-button" type="submit">Zapisz profil</button></div></div>
    </form>
  </div></div></AppShell>;
}
