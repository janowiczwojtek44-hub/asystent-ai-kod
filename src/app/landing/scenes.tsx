import type { CSSProperties } from "react";
import { money } from "@/lib/booking/money.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { moneyByChannel } from "@/lib/stats/channels.mjs";
import { deepSky } from "@/lib/ui/sky.mjs";
import { tidy } from "@/lib/ui/typo.mjs";

const MESSAGES = [
  { channel: "E-mail", who: "Marta Zielińska", text: "Czy da się przyjechać w piątek po 16?", state: "Szkic gotowy", kind: "draft" },
  { channel: "WhatsApp", who: "Tomek", text: "Ile za przegląd przed wakacjami?", state: "Wysłane 21:42", kind: "sent" },
  { channel: "Instagram", who: "kasia.w", text: "Pięknie wyszło! Macie coś na sobotę?", state: "Wysłane 20:15", kind: "sent" },
  { channel: "Messenger", who: "Adam Nowak", text: "Zamawiałem coś innego, proszę o zwrot.", state: "Czeka na Ciebie", kind: "you" },
  { channel: "WhatsApp", who: "Mama", text: "Kupisz chleb po drodze?", state: "Prywatne, nie czyta", kind: "off" },
];
const EVENING = deepSky("2026-06-10", 1255);
const FREE = [["czw. 11.06", "9:00", "13:30"], ["pt. 12.06", "11:15", "16:00", "17:30"], ["sob. 13.06", "10:00"]];
const PLAN = [["9:00", "Koloryzacja, Anna Kowal", "Kolor: 7.1 i 8.0"], ["11:30", "Strzyżenie damskie, Ewa Lis", "Pierwszy raz, z polecenia"], ["14:00", "Upięcie, Kasia Dudek", "Proszę o telefon przed wizytą"]];

// Ta sama funkcja, z której powstają Statystyki, więc przykład wygląda jak w aplikacji.
const CHANNELS = moneyByChannel([["instagram", 31, 420000], ["google", 18, 265000], ["email", 9, 148000], ["plakat", 4, 52000]].map(([channel, visits, revenue_gr]) => ({ channel: String(channel), visits: Number(visits), revenue_gr: Number(revenue_gr) }))), [BEST] = CHANNELS;

/** Tyle wycinków widać od razu. Reszta czeka pod jednym kliknięciem, bo na telefonie wszystkie zajmowały ponad pięć ekranów. */
const FIRST = ["Wszystkie wiadomości w jednej skrzynce", "Odwołana wizyta sama szuka następnej osoby", "Oferta z Twojego cennika"];

/** Wycinki aplikacji. Każdy wygląda jak to, czym jest: skrzynka, poprawiony szkic, kartka oferty, post, statystyki i poranny e-mail. */
const SCENES = [
  { title: "Wszystkie wiadomości w jednej skrzynce", body: "E-mail, WhatsApp, Messenger, Instagram i komentarze z Facebooka. Asystent układa je według spraw i od razu pisze odpowiedź. Prywatnych rozmów, które wskażesz, nie rusza.",
    scene: <ul className="sc-inbox">{MESSAGES.map(item => <li key={item.text} className={`is-${item.kind}`}><span><b>{item.who}</b><small>{item.channel}</small></span><p>{item.text}</p><em>{item.state}</em></li>)}</ul> },
  { title: "Odwołana wizyta sama szuka następnej osoby", body: "Ktoś rezygnuje, a Ty masz zajęte ręce. Osoby, które chciały przyjść wcześniej, dostają e-mail z wolną godziną. Kto pierwszy kliknie, ten ją ma, a Ty widzisz, ile odzyskałeś.",
    scene: <div className="sc-mail"><p><b>Salon Ania: zwolniło się jutro o 14:00, bierzesz?</b><small>do 3 osób z listy</small></p><ul><li><b>12:04</b><span>Anna Kowal odwołuje koloryzację</span></li><li><b>12:05</b><span>E-mail do osób, które chciały wcześniej<small>Ewa Lis, Kasia Dudek, Marta Wilk</small></span></li><li><b>12:11</b><span>Kasia Dudek bierze ten termin<small>Odzyskane: 180 zł</small></span></li></ul></div> },
  { title: "Z każdą poprawką pisze bardziej jak Ty", body: "Poprawiasz szkic, a asystent zapamiętuje, jak napisał on, a jak Ty. Gdy czegoś nie wie, nie zgaduje. Raz dziennie zadaje Ci jedno pytanie, a z Twojej odpowiedzi od razu powstają szkice do wszystkich, którzy o to pytali.",
    scene: <div className="sc-learn"><ul><li><small>Szkic asystenta</small><p><s>Uprzejmie informujemy, że dysponujemy wolnym terminem w piątek o godzinie 16:00.</s></p></li><li className="is-yours"><small>Twoja poprawka</small><p>Dzień dobry! Mam wolny piątek o 16:00, zapisać Panią?</p></li><li className="is-next"><small>Następny szkic</small><p>Dzień dobry! Mam jeszcze sobotę o 10:00, zapisać Pana?</p></li></ul>
      <p className="sc-asked"><span>Trzy osoby pytały: „Czy robicie keratynę?”</span><b>Co im odpisać?</b></p></div> },
  { title: "Oferta z Twojego cennika", body: "Klient podaje metraż, cennik liczy kwotę, a asystent składa ofertę. Klient przyjmuje ją w telefonie, a Ty jednym kliknięciem umawiasz termin.",
    scene: <div className="sc-paper"><p className="sc-paper-top"><b>Oferta</b><span>Remonty Darka</span></p>
      <table><tbody><tr><td>Malowanie ścian, dwie warstwy</td><td>40 m²</td><td>1 200 zł</td></tr><tr><td>Gruntowanie</td><td>40 m²</td><td>280 zł</td></tr><tr><td>Zabezpieczenie podłóg i mebli</td><td>1 szt.</td><td>120 zł</td></tr></tbody><tfoot><tr><td colSpan={2}>Razem brutto</td><td>1 600 zł</td></tr></tfoot></table>
      <p className="sc-paper-ok">Klient przyjął ofertę dziś o 19:12</p></div> },
  { title: "Posty ze zdjęć, które już masz", body: "Wrzucasz zdjęcia do galerii, a asystent proponuje posty na Facebooka i Instagram. Wolne terminy zamieniasz w gotową grafikę jednym kliknięciem.",
    scene: <figure className="sc-post"><div style={{ "--a": EVENING.top, "--b": EVENING.mid, "--c": EVENING.low } as CSSProperties}><b>{tidy("Wolne terminy w tym tygodniu")}</b>
      <ul>{FREE.map(([day, ...hours]) => <li key={day}><span>{day}</span>{hours.map(hour => <i key={hour}>{hour}</i>)}</li>)}</ul></div>
      <figcaption>Zostało kilka godzin przed weekendem. Zarezerwuj swoją w linku na profilu. <small>Zaplanowane: środa, 18:00</small></figcaption></figure> },
  { title: "Wiesz, czy Instagram się opłaca", body: "Każda wizyta pamięta, skąd przyszedł klient: z rozmowy, z oferty czy z linku do rezerwacji. Zamiast polubień widzisz pieniądze, które przyniósł każdy kanał.",
    scene: <div className="sc-money"><p>{BEST.label} {BEST.brought}<b>{money(BEST.revenueGr)}</b></p><table><tbody>{CHANNELS.map(item => <tr key={item.key}><th scope="row">{item.label}<i style={{ width: `${(item.revenueGr / BEST.revenueGr) * 100}%` }} /></th><td>{item.visits} {pluralPl(item.visits, ["wizyta", "wizyty", "wizyt"])}</td><td>{money(item.revenueGr)}</td></tr>)}</tbody></table></div> },
  { title: "Rano wiesz, co Cię czeka", body: "Plan dnia przychodzi e-mailem, zanim zaczniesz: kto, o której, z czym i na co uważać. W aplikacji jest jeszcze trasa do klientów i numery telefonów pod ręką.",
    scene: <div className="sc-mail"><p><b>Plan na dziś: 3 wizyty, pierwsza o 9:00</b><small>do Ciebie, 7:00</small></p><ul>{PLAN.map(([time, who, note]) => <li key={time}><b>{time}</b><span>{who}{note && <small>{note}</small>}</span></li>)}</ul></div> },
];

const Rows = ({ items }: { items: typeof SCENES }) => <div className="sc-rows">{items.map(item => <article key={item.title}><div><h3>{tidy(item.title)}</h3><p>{tidy(item.body)}</p></div><div className="sc" aria-label={`Przykład: ${item.title.toLowerCase()}`} role="img">{item.scene}</div></article>)}</div>;

export default function Scenes() {
  const rest = SCENES.filter(item => !FIRST.includes(item.title));
  return <section className="site-part" id="reszta" aria-labelledby="scenes-title"><div className="site-in">
    <h2 id="scenes-title">Reszta dnia też mieści się w jednym miejscu</h2>
    <Rows items={SCENES.filter(item => FIRST.includes(item.title))} />
    <details className="sc-more"><summary>Zobacz jeszcze: posty, statystyki, plan dnia i naukę Twojego stylu</summary><Rows items={rest} /></details>
    <p className="site-more">{tidy("Do tego kartoteka klientów z historią wizyt, grafik zespołu, prośby o opinie w Google i plakat z kodem QR.")}</p>
  </div></section>;
}
