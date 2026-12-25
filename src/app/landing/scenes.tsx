import type { CSSProperties } from "react";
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

/** Cztery wycinki aplikacji. Każdy wygląda jak to, czym jest: skrzynka, kartka oferty, post i poranny e-mail. */
const SCENES = [
  { title: "Wszystkie wiadomości w jednej skrzynce", body: "E-mail, WhatsApp, Messenger, Instagram i komentarze z Facebooka. Asystent układa je według spraw i od razu pisze odpowiedź. Prywatnych rozmów, które wskażesz, nie rusza.",
    scene: <ul className="sc-inbox">{MESSAGES.map(item => <li key={item.text} className={`is-${item.kind}`}><span><b>{item.who}</b><small>{item.channel}</small></span><p>{item.text}</p><em>{item.state}</em></li>)}</ul> },
  { title: "Oferta z Twojego cennika", body: "Klient podaje metraż, cennik liczy kwotę, a asystent składa ofertę. Klient przyjmuje ją w telefonie, a Ty jednym kliknięciem umawiasz termin.",
    scene: <div className="sc-paper"><p className="sc-paper-top"><b>Oferta</b><span>Remonty Darka</span></p>
      <table><tbody><tr><td>Malowanie ścian, dwie warstwy</td><td>40 m²</td><td>1 200 zł</td></tr><tr><td>Gruntowanie</td><td>40 m²</td><td>280 zł</td></tr><tr><td>Zabezpieczenie podłóg i mebli</td><td>1 szt.</td><td>120 zł</td></tr></tbody><tfoot><tr><td colSpan={2}>Razem brutto</td><td>1 600 zł</td></tr></tfoot></table>
      <p className="sc-paper-ok">Klient przyjął ofertę dziś o 19:12</p></div> },
  { title: "Posty ze zdjęć, które już masz", body: "Wrzucasz zdjęcia do galerii, a asystent proponuje posty na Facebooka i Instagram. Wolne terminy zamieniasz w gotową grafikę jednym kliknięciem.",
    scene: <figure className="sc-post"><div style={{ "--a": EVENING.top, "--b": EVENING.mid, "--c": EVENING.low } as CSSProperties}><b>{tidy("Wolne terminy w tym tygodniu")}</b>
      <ul>{FREE.map(([day, ...hours]) => <li key={day}><span>{day}</span>{hours.map(hour => <i key={hour}>{hour}</i>)}</li>)}</ul></div>
      <figcaption>Zostało kilka godzin przed weekendem. Zarezerwuj swoją w linku na profilu. <small>Zaplanowane: środa, 18:00</small></figcaption></figure> },
  { title: "Rano wiesz, co Cię czeka", body: "Plan dnia przychodzi e-mailem, zanim zaczniesz: kto, o której, z czym i na co uważać. W aplikacji jest jeszcze trasa do klientów i numery telefonów pod ręką.",
    scene: <div className="sc-mail"><p><b>Plan na dziś: 3 wizyty, pierwsza o 9:00</b><small>do Ciebie, 7:00</small></p><ul>{PLAN.map(([time, who, note]) => <li key={time}><b>{time}</b><span>{who}{note && <small>{note}</small>}</span></li>)}</ul></div> },
];

export default function Scenes() {
  return <section className="site-part" id="reszta" aria-labelledby="scenes-title"><div className="site-in">
    <h2 id="scenes-title">Reszta dnia też mieści się w jednym miejscu</h2>
    <div className="sc-rows">{SCENES.map(item => <article key={item.title}><div><h3>{tidy(item.title)}</h3><p>{tidy(item.body)}</p></div><div className="sc" aria-label={`Przykład: ${item.title.toLowerCase()}`} role="img">{item.scene}</div></article>)}</div>
    <p className="site-more">{tidy("Do tego kartoteka klientów z historią wizyt, grafik zespołu, prośby o opinie w Google, plakat z kodem QR i statystyki.")}</p>
  </div></section>;
}
