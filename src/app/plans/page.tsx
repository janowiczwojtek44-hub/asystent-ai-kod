import Link from "next/link";
import { redirect } from "next/navigation";
import AppShell from "@/app/app-shell";
import { comparePlans, type Offer } from "@/app/landing/compare-plans";
import OrganizationSelectionRequired from "@/app/organization-selection-required";
import TrialCard, { type TrialStatus } from "@/app/plans/trial-card";
import { getWorkspaceContext } from "@/lib/supabase/workspace";
import { createClient } from "@/lib/supabase/server";
import { SALES_CONTACT, planMailto } from "@/lib/sales-contact";
import { loadAllowance } from "@/lib/ai/allowance-server";
import { TRIAL_DAYS, answersLabel, endedNote } from "@/lib/ai/allowance-view.mjs";
import { loadShellStatus } from "@/app/shell/status";
import BrandMark from "@/app/brand-mark";
import BrandName from "@/app/brand-name";

export const metadata = { title: "Plany i cennik" };
export const dynamic = "force-dynamic";

const TRIAL_FEATURES = ["Skrzynka z AI: Gmail i inne poczty, Messenger, Instagram, WhatsApp", "Kalendarz, rezerwacje online, przypomnienia i zaliczki", "Kartoteka klientów", "Cennik i oferty PDF", "Social media: posty, planowanie i komentarze", "Styl i wiedza AI, statystyki"];
const UNKNOWN_TRIAL: TrialStatus = { status: "unavailable", endsAt: null };

export default async function PlansPage() {
  const context = await getWorkspaceContext();
  if (context.status === "ambiguous") return <OrganizationSelectionRequired />;
  if (context.status !== "ready" && context.status !== "incomplete") return redirect("/");
  const supabase = await createClient();
  const [{ data, error }, { data: trialData }, { data: { user } }] = await Promise.all([
    supabase!.rpc("get_package_offers"),
    supabase!.rpc("get_free_trial_status"),
    supabase!.auth.getUser(),
  ]);
  const offers = comparePlans((Array.isArray(data) ? data : []) as Offer[]);
  const trial = (trialData && typeof trialData === "object" ? trialData : UNKNOWN_TRIAL) as TrialStatus;
  const userEmail = context.status === "ready" ? context.userEmail : user?.email || "";
  const featured = offers.length >= 3 ? 1 : -1;
  const needsProfile = context.status === "incomplete";
  const allowance = context.status === "ready" ? await loadAllowance(context.organizationId) : null;
  const ended = context.status === "ready" && allowance?.source === "none" && allowance.ended
    ? endedNote(allowance, (await loadShellStatus(supabase!, context.organizationId, { inbox: true, calendar: false, social: false }))?.inbox) : null;

  const content = <div className="content module-page plans-page"><h1 className="sr-only">Plany i cennik</h1><div className="ws">
    <div className="ws-bar"><p className="ws-lead">{ended ? "" : `Zacznij od ${TRIAL_DAYS} darmowych dni. `}Plan opłacasz bezpośrednio u nas, karty w aplikacji nie podajesz. Po zaksięgowaniu włączamy go na koncie {userEmail}.</p></div>

    {ended && <section className="ws-note" aria-label="Twój plan"><p><strong>{ended.title}.</strong> {ended.summary} {ended.collecting}</p></section>}

    {needsProfile && <div className="form-message plans-profile-hint" role="note">Najpierw opisz swoją firmę. Asystent korzysta z tych danych w odpowiedziach i postach. <Link className="text-link" href="/onboarding">Dokończ profil firmy</Link></div>}

    <section className="ws-card plans" aria-label="Plany">
    <ol className="plans-steps" aria-label="Jak zamówić plan">
      <li><strong>Wypróbuj za darmo</strong><span>{TRIAL_DAYS} dni ze wszystkimi funkcjami, bez karty.</span></li>
      <li><strong>Zamów plan</strong><span>Napisz albo zadzwoń, prześlemy dane do płatności.</span></li>
      <li><strong>Gotowe</strong><span>Włączamy plan, zwykle tego samego dnia.</span></li>
    </ol>

    <div className="plans-grid">
      <TrialCard initial={trial} features={TRIAL_FEATURES} needsProfile={needsProfile} />
      {error ? <div className="form-message error" role="alert">Nie udało się wczytać planów. Skontaktuj się z nami: <a href={SALES_CONTACT.phoneHref}>{SALES_CONTACT.phone}</a>.</div>
        : !offers.length ? <article className="plan-card"><h2>Plan dla Twojej firmy</h2><p className="plan-description">Płatne plany są właśnie przygotowywane. Napisz do nas, a dobierzemy plan do Twojej firmy.</p><a className="secondary-button" href={planMailto("dopasowany do mojej firmy", userEmail)}>Napisz do nas</a></article>
        : offers.map((offer, index) => <article key={offer.id} className={`plan-card ${index === featured ? "plan-featured" : ""}`}>
          <h2>{offer.name}{index === featured && <span className="ws-pill accent">Polecamy</span>}</h2>
          <p className="plan-price">{offer.value}{offer.monthly && <small>miesięcznie</small>}</p>
          {offer.description && <p className="plan-description">{offer.description}</p>}
          <ul>{answersLabel(offer.answers) && <li><strong>{answersLabel(offer.answers)}</strong></li>}{offer.includes && <li><strong>Wszystko z planu {offer.includes}</strong></li>}{offer.features.map(feature => <li key={feature}>{feature}</li>)}</ul>
          <a className="secondary-button" href={planMailto(offer.name, userEmail)}>Zamów plan {offer.name}</a>
        </article>)}
    </div>
    {offers.some(offer => answersLabel(offer.answers)) && <p className="plans-included">Odpowiedzi AI to wspólny limit na wiadomości, komentarze, wyceny i posty. Liczba jest przybliżona, bo długie teksty zużywają więcej. Licznik rusza od nowa pierwszego dnia miesiąca, a gdy limit się skończy, wiadomości przychodzą dalej, tylko asystent nie pisze.</p>}
    <p className="plans-included">W każdym planie: profil firmy, integracje i ustawienia konta. Zamówienie oznacza akceptację <a href="/regulamin">Regulaminu</a> i <a href="/umowa-powierzenia">Umowy powierzenia</a>.</p>
    </section>

    <section className="ws-note plans-contact">
      <p><strong>Wolisz porozmawiać?</strong> Pomożemy wybrać plan i ustawić asystenta w Twojej firmie.</p>
      <div className="section-actions"><a className="secondary-button" href={SALES_CONTACT.phoneHref}>Zadzwoń: {SALES_CONTACT.phone}</a><a className="secondary-button" href={`mailto:${SALES_CONTACT.email}`}>{SALES_CONTACT.email}</a></div>
    </section>
  </div></div>;

  if (context.status === "incomplete") return <main className="plans-standalone">
    <header className="plans-standalone-bar"><Link className="brand" href="/"><BrandMark /><BrandName /></Link><form action="/auth/signout" method="post"><button className="text-button" type="submit">Wyloguj się</button></form></header>
    {content}
  </main>;
  return <AppShell {...context} activePath="/plans">{content}</AppShell>;
}
