import Link from "next/link";
import AppIcon from "@/app/app-icon";
import ThemeToggle from "@/app/theme-toggle";
import { getSystemAdminActor } from "@/lib/admin/system-admin";
import { getSession, getSessionMembership } from "@/lib/supabase/session";
import { SALES_CONTACT } from "@/lib/sales-contact";
import BrandMark from "@/app/brand-mark";
import TabbarMore from "@/app/tabbar-more";
import FreshOnReturn from "@/app/fresh-on-return";
import GuideTour from "@/app/help/guide-tour";
import HelpButton from "@/app/help/help-button";
import SolidIcon from "@/app/solid-icon";
import Rail from "@/app/shell/rail";
import Tabbar from "@/app/shell/tabbar";
import { Badge } from "@/app/shell/live";
import { loadShellStatus } from "@/app/shell/status";
import { BRAND } from "@/lib/brand.mjs";
import { loadAllowance } from "@/lib/ai/allowance-server";
import { TRIAL_DAYS, allowanceNotice, endedNote } from "@/lib/ai/allowance-view.mjs";
import StopCollecting from "@/app/plans/stop-collecting";

/** Punkty, które podświetla przewodnik (data-tour). */
const TOUR: Record<string, string> = { "/": "start", "/inbox": "inbox", "/calendar": "calendar", "/quotes": "quotes", "/social": "social", "/integrations": "more" };

/** Dolny pasek na telefonie: cztery najczęstsze ekrany, każdy we własnym kolorze. Reszta jest pod „Więcej”. */
const TABS = [
  { label: "Start", icon: "home-2", href: "/", hue: "night" },
  { label: "Skrzynka", icon: "messages-2", href: "/inbox", hue: "blue" },
  { label: "Kalendarz", icon: "calendar-1", href: "/calendar", hue: "paper" },
  { label: "Social", icon: "share", href: "/social", hue: "orange" },
];
/** Ekrany, na których czekają sprawy: ich liczba stoi na ikonie. */
const COUNTED: Record<string, "inbox" | "calendar" | "social"> = { "/inbox": "inbox", "/calendar": "calendar", "/social": "social" };

/** Co daje zakładka: zdanie na ekran, który widzi firma bez tej części w planie. */
const WHAT_IT_GIVES: Record<string, string> = {
  "/inbox": "Wiadomości od klientów w jednym miejscu, z odpowiedzią gotową do zatwierdzenia.",
  "/calendar": "Wizyty, strona rezerwacji online i przypomnienia, które same wychodzą do klientów.",
  "/clients": "Kontakt, historia wizyt i notatki o każdym kliencie.",
  "/quotes": "Cennik, z którego asystent liczy wyceny i robi oferty w PDF.",
  "/social": "Posty na Facebooka i Instagrama, które powstają i publikują się o wybranej porze.",
  "/style": "Asystent pisze Twoim stylem i odpowiada z wiedzy o Twojej firmie.",
  "/statistics": "Ile czasu oszczędzasz i kiedy klienci najczęściej się odzywają.",
};

/** Te ekrany po każdym wejściu same pobierają dane w przeglądarce. */
const LOADS_ITSELF = new Set(["/inbox", "/social"]);

type NavItem = { label: string; icon: string; href: string; feature: string; section?: "settings" };
const navigation: NavItem[] = [
  { label: "Start", icon: "home-2", href: "/", feature: "" },
  { label: "Skrzynka odbiorcza", icon: "messages-2", href: "/inbox", feature: "gmail" },
  { label: "Kalendarz", icon: "calendar-1", href: "/calendar", feature: "google_calendar" },
  { label: "Klienci", icon: "people", href: "/clients", feature: "google_calendar" },
  { label: "Cennik", icon: "receipt-2", href: "/quotes", feature: "quotes" },
  { label: "Social media", icon: "share", href: "/social", feature: "social_publish" },
  { label: "Styl i wiedza AI", icon: "magicpen", href: "/style", feature: "ai_style" },
  { label: "Statystyki", icon: "chart-2", href: "/statistics", feature: "statistics" },
  { label: "Integracje", icon: "link-2", href: "/integrations", feature: "integrations", section: "settings" },
  { label: "Profil firmy", icon: "building", href: "/company", feature: "company_profile", section: "settings" },
  { label: "Konto", icon: "setting-2", href: "/settings", feature: "settings", section: "settings" },
  { label: "Plany i cennik", icon: "crown-1", href: "/plans", feature: "", section: "settings" },
  { label: "Pomoc", icon: "message-question", href: "/pomoc", feature: "", section: "settings" },
];

export default async function AppShell({
  children,
  userEmail,
  businessName,
  industry,
  role,
  activePath,
}: {
  children: React.ReactNode;
  userEmail: string;
  businessName: string;
  industry: string;
  role?: string;
  activePath: string;
}) {
  const items = [...navigation];
  const [adminActor, { supabase, user }, membership] = await Promise.all([getSystemAdminActor(), getSession(), getSessionMembership()]);
  const organizationId = membership?.kind === "single" ? membership.membership.organization_id : null, manyCompanies = membership?.kind === "single" && membership.companies > 1;
  const featureAccess = new Map<string, boolean>();
  const limited = supabase && user && adminActor.status !== "authorized";
  const [access, trial, allowance] = await Promise.all([
    limited && organizationId ? supabase.rpc("my_feature_access", { target_organization_id: organizationId, features: [...new Set(items.map(item => item.feature).filter(Boolean))] }) : null,
    limited ? supabase.rpc("get_free_trial_status") : null,
    limited && organizationId ? loadAllowance(organizationId) : null,
  ]);
  // Bez odpowiedzi z bazy nie udajemy, że plan czegoś nie obejmuje: dostęp i tak sprawdza baza i API.
  if (access && !access.error) for (const item of items) if (item.feature) featureAccess.set(item.href, (access.data as Record<string, boolean> | null)?.[item.feature] === true);
  const trialData = trial?.data;
  const trialEndsAt = trialData && typeof trialData === "object" && (trialData as { status?: string }).status === "active" ? String((trialData as { endsAt?: string }).endsAt || "") : "";
  const trialLeft = trialEndsAt ? trialRemaining(trialEndsAt) : "", canTry = (trialData as { status?: string } | null)?.status === "available";
  const noActivePackage = adminActor.status !== "authorized" && featureAccess.size > 0 && [...featureAccess.values()].every(allowed => !allowed);
  if (adminActor.status === "authorized") items.push({ label: "Panel administratora", icon: "shield-tick", href: "/admin", feature: "", section: "settings" });
  const lockedLabels = items.filter(item => item.feature && featureAccess.get(item.href) === false).map(item => item.label);
  const upsell = adminActor.status === "authorized"
    ? { title: "Więcej w wyższym planie", body: "Podgląd: tak klienci bez pełnego planu widzą tę zachętę.", cta: "Zobacz plany" }
    : noActivePackage ? { title: canTry ? `${TRIAL_DAYS} dni za darmo` : "Zamów plan", body: canTry ? "Wszystkie funkcje, bez karty." : "Asystent znów zacznie odpisywać klientom.", cta: "Zobacz plany" }
    : trialLeft ? { title: `Okres próbny: ${trialLeft}`, body: "Zamów plan, żeby asystent dalej odpisywał klientom bez przerwy.", cta: "Zamów plan" }
    : lockedLabels.length ? { title: "Więcej w wyższym planie", body: `Dojdą: ${lockedLabels.slice(0, 2).join(" i ")}${lockedLabels.length > 2 ? ` oraz ${lockedLabels.length - 2} inne` : ""}.`, cta: "Porównaj plany" }
    : null;
  const lockPath = items.find(item => item.href !== "/" && (item.href === activePath || activePath.startsWith(`${item.href}/`)))?.href || activePath;
  const activeLabel = items.find(item => item.href === activePath || (item.href !== "/" && activePath.startsWith(`${item.href}/`)))?.label || (activePath === "/knowledge" ? "Styl i wiedza AI" : activePath === "/pomoc" ? "Pomoc" : "Start");

  const isActive = (href: string) => href === activePath || (href !== "/" && activePath.startsWith(`${href}/`));
  const isLocked = (href: string) => href !== "/" && adminActor.status !== "authorized" && featureAccess.get(href) === false;
  // Po końcu próby albo planu wiadomości przychodzą dalej, więc liczymy je także przy zamkniętej skrzynce.
  const collecting = allowance?.source === "none" && Boolean(allowance.collectUntil);
  // Celowo bez „await”: menu nie czeka na liczby, dochodzą chwilę po ekranie.
  const status = supabase && organizationId
    ? loadShellStatus(supabase, organizationId, { inbox: !isLocked("/inbox") || collecting, calendar: !isLocked("/calendar"), social: !isLocked("/social") }) : Promise.resolve(null);

  const locked = (activePath !== "/" && adminActor.status !== "authorized" && featureAccess.get(lockPath) === false) || (activePath === "/" && noActivePackage);
  const ended = locked && noActivePackage && allowance?.source === "none" && allowance.ended ? endedNote(allowance, (await status)?.inbox) : null;
  const paused = allowanceNotice(allowance);

  function navItems(list = items) {
    return list.flatMap((item, index) => {
      const sectionStart = item.section === "settings" && list[index - 1]?.section !== "settings"
        ? [<div key="settings-label" className="nav-section-label">Ustawienia</div>, <span key="settings-gap" className="nav-section-gap" aria-hidden="true" />]
        : [];
      const active = isActive(item.href), locked = isLocked(item.href);
      const content = <><span className="nav-icon"><SolidIcon name={item.icon} size={20} /></span><span className="nav-label">{item.label}</span>{COUNTED[item.href] && !locked && <Badge kind={COUNTED[item.href]} status={status} dot />}{locked && <span className="nav-status" aria-label="Plan nie obejmuje tej funkcji"><AppIcon name="lock" size={13} /></span>}{!item.href && <span className="nav-status">Wkrótce</span>}</>;
      return [...sectionStart, item.href
        ? <Link key={item.label} title={item.label} data-tour={TOUR[item.href]} className={`nav-item ${active ? "active" : ""} ${locked ? "nav-locked" : ""}`} href={item.href} aria-current={active ? "page" : undefined}>{content}</Link>
        : <span key={item.label} title={`${item.label}: wkrótce`} className="nav-item nav-disabled" aria-disabled="true">{content}</span>];
    });
  }

  return (
    <main className="shell" data-titled={activePath === "/" ? undefined : ""}>
      <Rail activePath={lockPath}
        brand={<Link className="rail-brand" href="/" title="Start"><BrandMark /><span className="nav-label"><strong>{BRAND}</strong><small>{businessName}</small></span></Link>}
        foot={<>
          {upsell && <Link className="rail-upsell" href="/plans" title={`${upsell.title}. ${upsell.body}`}>
            <span className="rail-upsell-icon"><SolidIcon name="crown-1" size={18} /></span>
            <span className="nav-label"><strong>{upsell.title}</strong><small>{upsell.cta}</small></span>
          </Link>}
          <div className="user-row"><span className="user-avatar" title={userEmail}>{(userEmail || "U").slice(0, 1).toUpperCase()}</span><span className="nav-label"><strong>{userEmail}</strong><small>{industry || "Właściciel"}</small></span><form action="/auth/signout" method="post"><button className="icon-button" aria-label="Wyloguj się" title="Wyloguj się"><SolidIcon name="logout-02" size={18} /></button></form></div>
        </>}>
        {navItems()}
        {manyCompanies && <Link className="nav-item" href="/workspace/select" title="Zmień firmę"><span className="nav-icon"><SolidIcon name="repeat-arrow" size={20} /></span><span className="nav-label">Zmień firmę</span></Link>}
      </Rail>
      <section className="main-area">
        <header className="topbar">
          <div className="topbar-title" aria-hidden="true"><span><SolidIcon name={items.find(item => item.href === lockPath)?.icon || "home-2"} size={20} /></span><strong><span className="wide">{activeLabel}</span><span className="narrow">{TABS.find(tab => tab.href === lockPath)?.label || activeLabel}</span></strong></div>
          <div className="top-actions"><span className="today">{new Intl.DateTimeFormat("pl-PL", { weekday: "long", day: "numeric", month: "long", timeZone: "Europe/Warsaw" }).format(new Date())}</span><HelpButton /><ThemeToggle /><Link className="user-avatar" href="/settings" aria-label="Twoje konto" title={userEmail}>{(userEmail || "U").slice(0, 1).toUpperCase()}</Link></div>
        </header>
        {paused ? <div className="trial-banner is-out" role="status"><span>{paused.text}</span><Link href={paused.href}>{paused.cta}</Link></div>
          : trialLeft && <div className="trial-banner" role="status"><span>Okres próbny: zostało {trialLeft}</span><Link href="/plans">Zamów plan</Link></div>}
        {locked
          ? <div className="content module-page"><section className="package-locked-card"><div className="package-locked-preview" aria-hidden="true" inert>{children}</div><div className="package-locked-message">
              <span className="package-locked-icon"><AppIcon name={items.find(item => item.href === lockPath)?.icon || "lock"} size={22} /></span>
              {ended ? <><h1>{ended.title}</h1>
                {ended.summary && <p className="package-locked-count">{ended.summary}</p>}
                <p>{ended.collecting}</p>
                <Link className="primary-button" href="/plans">Zamów plan</Link>
                {collecting && ["owner", "admin"].includes(role || "") && <StopCollecting />}</> : <>
              <h1>{canTry ? activePath === "/" ? `Wypróbuj wszystko przez ${TRIAL_DAYS} dni za darmo` : `${activeLabel}: wypróbuj przez ${TRIAL_DAYS} dni za darmo` : activePath === "/" ? "Wybierz plan, żeby wrócić do pracy" : `${activeLabel}: tej części nie ma w Twoim planie`}</h1>
              <p>{WHAT_IT_GIVES[lockPath] || "Skrzynka, kalendarz z rezerwacjami, klienci, oferty i posty w jednym miejscu."} {canTry ? `Bez karty, a po ${TRIAL_DAYS} dniach nic nie pobieramy.` : "Twoje dane czekają, plan włączymy zwykle tego samego dnia."}</p>
              <Link className="primary-button" href="/plans">{canTry ? `Zacznij ${TRIAL_DAYS} dni za darmo` : "Zobacz plany"}</Link></>}
              <p className="package-locked-contact">Pytania? <a href={SALES_CONTACT.phoneHref}>{SALES_CONTACT.phone}</a> lub <a href={`mailto:${SALES_CONTACT.email}`}>{SALES_CONTACT.email}</a></p>
            </div></section></div>
          : LOADS_ITSELF.has(activePath) ? children : <FreshOnReturn version={crypto.randomUUID()}>{children}</FreshOnReturn>}
      </section>
      <Tabbar activePath={activePath}>
        {TABS.map(tab => <Link key={tab.href} href={tab.href} data-tour={TOUR[tab.href]} className={`tabbar-item hue-${tab.hue} ${isActive(tab.href) ? "active" : ""} ${isLocked(tab.href) ? "nav-locked" : ""}`} aria-current={isActive(tab.href) ? "page" : undefined}>
          <span className="tab-disc">{tab.href === "/" ? <BrandMark /> : <SolidIcon name={tab.icon} size={20} />}</span><span>{tab.label}</span>
          {COUNTED[tab.href] && !isLocked(tab.href) && <Badge kind={COUNTED[tab.href]} status={status} />}
        </Link>)}
        <TabbarMore active={!TABS.some(tab => isActive(tab.href))} icon={<SolidIcon name="category" size={20} />} menu={<>
          <nav aria-label="Menu aplikacji">
            {navItems(items.filter(item => !TABS.some(tab => tab.href === item.href)))}
            {manyCompanies && <Link className="nav-item" href="/workspace/select"><span className="nav-icon"><SolidIcon name="repeat-arrow" size={20} /></span><span className="nav-label">Zmień firmę</span></Link>}
            <form action="/auth/signout" method="post"><button className="nav-item nav-signout"><span className="nav-icon"><SolidIcon name="logout-02" size={20} /></span><span className="nav-label">Wyloguj się</span></button></form>
          </nav>
        </>} />
      </Tabbar>
      <GuideTour />
    </main>
  );
}

/** "2 dni 5 godz." / "5 godz." / "mniej niż godzina" until the given instant. */
function trialRemaining(endsAt: string) {
  const hours = Math.floor((new Date(endsAt).getTime() - Date.now()) / 3_600_000);
  if (!Number.isFinite(hours) || hours < 1) return "mniej niż godzina";
  const days = Math.floor(hours / 24), rest = hours % 24;
  const dayLabel = days === 1 ? "dzień" : "dni";
  return days ? `${days} ${dayLabel}${rest ? ` ${rest} godz.` : ""}` : `${rest} godz.`;
}
