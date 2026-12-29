import Link from "next/link";
import type { CSSProperties } from "react";
import BrandMark from "@/app/brand-mark";
import AutoSwitches from "@/app/landing/auto-switches";
import { comparePlans } from "@/app/landing/compare-plans";
import { loadOffers } from "@/app/landing/offers";
import { NIGHT, NightStreet } from "@/app/landing/night-screen";
import { SALES_CONTACT } from "@/lib/sales-contact";
import { STORIES } from "@/lib/trades/stories.mjs";
import { tidy } from "@/lib/ui/typo.mjs";
import BrandName from "@/app/brand-name";
import { TRIAL_ANSWERS, TRIAL_ANSWERS_NOTE, TRIAL_DAYS, answersLabel } from "@/lib/ai/allowance-view.mjs";

const PROMISES = [
  { title: "Kwoty liczy cennik, nie AI", body: "Asystent nie podaje cen z głowy. Bierze je z Twojej listy usług i cennika, a nietypowe zapytania zostawia Tobie." },
  { title: "Trudne sprawy zawsze czekają", body: "Reklamacji, zaliczek i pytań bez pewnej odpowiedzi nigdy nie wysyła sam, nawet z włączonym automatem." },
  { title: "Dane klientów są ukrywane", body: "Nazwiska, adresy, telefony, e-maile i numery PESEL zamieniamy na znaczniki, zanim treść trafi do modelu AI." },
];

export function Control() {
  return <section className="site-part" id="kontrola" aria-labelledby="control-title"><div className="site-in">
    <h2 id="control-title">Kontrola zostaje u Ciebie</h2>
    <p className="site-lead">Na początku każda odpowiedź czeka na Twoje kliknięcie. Gdy nabierzesz zaufania, włączysz automat tylko tam, gdzie chcesz.</p>
    <div className="ct"><AutoSwitches /><ul>{PROMISES.map(item => <li key={item.title}><h3>{item.title}</h3><p>{tidy(item.body)}</p></li>)}<li><Link href="/bezpieczenstwo">Jak dbamy o bezpieczeństwo danych</Link></li></ul></div>
  </div></section>;
}

/** Pytanie klienta mówi o branży więcej niż ikona. */
const question = (story: typeof STORIES[number]) => story.moments.flatMap(moment => (moment.kind === "message" ? [moment.client] : [])).sort((left, right) => left.length - right.length)[0] || "";

export function Trades({ current = "" }: { current?: string }) {
  const list = STORIES.filter(story => story.key !== current);
  return <section className="site-part" id="branze" aria-labelledby="trades-title"><div className="site-in">
    <h2 id="trades-title">{current ? "Inne branże" : "Zna pracę w Twojej branży"}</h2>
    {!current && <p className="site-lead">Gotowe usługi z czasem trwania, pytania do klienta i treści przypomnień. Wybierz swoją branżę i zobacz cały dzień.</p>}
    <ul className="tr">{list.map(story => <li key={story.key}><Link href={`/dla/${story.key}`}><b>{story.chip}</b><span>„{tidy(question(story))}”</span></Link></li>)}</ul>
  </div></section>;
}

export async function Plans() {
  const plans = comparePlans(await loadOffers());
  return <section className="site-part" id="cennik" aria-labelledby="plans-title"><div className="site-in">
    <h2 id="plans-title">Cennik</h2>
    <p className="site-lead">Zacznij za darmo i bez karty. Plan wybierzesz, gdy zobaczysz asystenta na własnych wiadomościach.</p>
    <div className="pl" style={{ "--plans": plans.length + 1 } as CSSProperties}>
      <article className="is-trial"><h3>Na próbę</h3><p className="pl-price"><b>0 zł</b><span>przez {TRIAL_DAYS} dni</span></p><p>Wszystkie funkcje od pierwszej minuty i około {TRIAL_ANSWERS} odpowiedzi AI ({TRIAL_ANSWERS_NOTE}). Potem nic nie pobieramy i nic się samo nie przedłuża.</p><a className="primary-button" href="#zaloz-konto">Załóż konto</a></article>
      {plans.map(plan => <article key={plan.id}><h3>{plan.name}</h3><p className="pl-price"><b>{plan.value}</b>{plan.monthly && <span>miesięcznie</span>}</p>{plan.description && <p>{plan.description}</p>}
        {(plan.features.length > 0 || answersLabel(plan.answers)) && <ul>{answersLabel(plan.answers) && <li className="is-all">{answersLabel(plan.answers)}</li>}{plan.includes && <li className="is-all">Wszystko z planu {plan.includes}</li>}{plan.features.map(feature => <li key={feature}>{feature}</li>)}</ul>}</article>)}
      {!plans.length && <article><h3>Dla Twojej firmy</h3><p>Zakres dobieramy do liczby kanałów i wiadomości. Zadzwoń albo napisz.</p><p><a href={SALES_CONTACT.phoneHref}>{SALES_CONTACT.phone}</a></p></article>}
    </div>
    <p className="site-more">Plan zamawiasz bezpośrednio u nas: zadzwoń pod <a href={SALES_CONTACT.phoneHref}>{SALES_CONTACT.phone}</a> albo napisz na <a href={`mailto:${SALES_CONTACT.email}`}>{SALES_CONTACT.email}</a>. Włączymy go, gdy tylko zaksięgujemy płatność.</p>
  </div></section>;
}

const COMMON_FAQ = [
  { q: "Czy muszę podawać kartę?", a: `Nie. Pierwsze ${TRIAL_DAYS} dni jest za darmo, a po nich nic nie pobieramy. Plan opłacasz bezpośrednio u nas, kiedy chcesz.` },
  { q: "Czy AI wyśle coś bez mojej wiedzy?", a: "Nie, dopóki nie włączysz automatu dla danego kanału. Nawet wtedy reklamacje, zaliczki i pytania, na które nie ma pewnej odpowiedzi, czekają na Ciebie." },
  { q: "Czy zapłacę osobno za AI?", a: "Nie. AI jest w cenie planu i niczego nie podłączasz. Przy planie widać, ile odpowiedzi mieści się w miesiącu, a w aplikacji, ile już ich było. Gdy się skończą, wiadomości przychodzą dalej, tylko asystent czeka do pierwszego dnia miesiąca albo na wyższy plan." },
  { q: "Jakie skrzynki i kanały mogę połączyć?", a: "Gmail oraz skrzynki WP, Onet, Interia, o2, Yahoo, iCloud i inne z dostępem IMAP. Do tego WhatsApp Business, Messenger, Instagram i komentarze z Facebooka." },
  { q: "Czy klient musi coś instalować?", a: "Nie. Dostaje zwykły link do strony rezerwacji. Terminy zmienia i odwołuje z linku w e-mailu, bez zakładania konta." },
  { q: "Czy klient umówi się przez swojego asystenta AI?", a: "Tak, jeśli to włączysz. Klient mówi swojemu asystentowi „umów mnie na czwartek”, a termin trafia do Twojego kalendarza. Obowiązują te same wolne godziny i zaliczki co na stronie rezerwacji." },
  { q: "Co z RODO?", a: "Zawieramy z Tobą umowę powierzenia przetwarzania danych, a dane każdej firmy są oddzielone od pozostałych. Szczegóły są na stronie Bezpieczeństwo." },
];

export function Faq({ first = [] }: { first?: Array<{ q: string; a: string }> }) {
  return <section className="site-part" id="pytania" aria-labelledby="faq-title"><div className="site-in fq">
    <h2 id="faq-title">Pytania, które słyszymy najczęściej</h2>
    <div>{[...first, ...COMMON_FAQ].map(item => <details key={item.q}><summary>{tidy(item.q)}</summary><p>{tidy(item.a)}</p></details>)}</div>
  </div></section>;
}

/** Koniec strony to koniec dnia: ta sama ulica, tylko nocą. Świeci jedno okno. */
export function LastCall({ shops, chosen }: { shops: string[]; chosen: string }) {
  return <section className="site-last" aria-labelledby="last-title" style={NIGHT}>
    <i className="ds-stars" aria-hidden="true" />
    <div className="site-in"><h2 id="last-title">Zamykasz firmę, a asystent zostaje na zmianie.</h2>
      <p>Załóż konto, opisz firmę i podłącz pierwszą skrzynkę. Pierwsze odpowiedzi zobaczysz jeszcze dziś.</p>
      <div className="ds-cta"><a className="site-go" href="#zaloz-konto">Wypróbuj {TRIAL_DAYS} dni za darmo</a><a href={SALES_CONTACT.phoneHref}>{SALES_CONTACT.phone}</a></div></div>
    <NightStreet shops={shops} chosen={chosen} />
    <footer className="site-foot"><div className="site-in"><Link className="site-brand" href="/"><BrandMark /><BrandName /></Link>
      <nav aria-label="Dokumenty"><Link href="/regulamin">Regulamin</Link><Link href="/polityka-prywatnosci">Prywatność</Link><Link href="/umowa-powierzenia">Umowa powierzenia</Link><Link href="/bezpieczenstwo">Bezpieczeństwo</Link></nav>
      <a href={`mailto:${SALES_CONTACT.email}`}>{SALES_CONTACT.email}</a></div></footer>
  </section>;
}
