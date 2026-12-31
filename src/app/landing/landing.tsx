import "@/app/landing/landing.css";
import { startingPrice } from "@/app/landing/compare-plans";
import DayStory from "@/app/landing/day-story";
import Login from "@/app/landing/login";
import { loadOffers } from "@/app/landing/offers";
import { Intro, SiteHeader } from "@/app/landing/site-frame";
import { Control, Faq, LastCall, Plans, Trades } from "@/app/landing/parts";
import Scenes from "@/app/landing/scenes";
import TimeMath from "@/app/landing/time-math";
import TradeChoice from "@/app/landing/trade-choice";
import TryBooking from "@/app/landing/try-booking";
import WhoWaits from "@/app/landing/who-waits";
import { storyByKey, STREET } from "@/lib/trades/stories.mjs";
import { tidy } from "@/lib/ui/typo.mjs";

const SHOPS = STREET.map(key => storyByKey(key)!), STREET_STORIES = SHOPS.map(({ key, chip, open, moments }) => ({ key, chip, open, moments })), NEIGHBOURS = SHOPS.map(({ key, chip, open }) => ({ key, chip, open }));
// Pierwsza historia zaczyna się w środku ulicy, w salonie fryzjerskim.
const FIRST = "fryzjer", ORDERED = [...STREET_STORIES.filter(story => story.key === FIRST), ...STREET_STORIES.filter(story => story.key !== FIRST)];

export default async function Landing({ authState, accessState, next }: { authState?: string; accessState?: string; next?: string }) {
  return <TradeChoice initial={FIRST}><main className="site">
    <SiteHeader />
    <DayStory stories={ORDERED} shops={NEIGHBOURS}>
      <Intro title="Twoja firma odpisuje klientom, nawet gdy Ty pracujesz." lead="Asystent odpowiada na wiadomości, podaje wolne terminy, przypomina o wizytach i liczy wyceny z Twojego cennika." price={startingPrice(await loadOffers())} />
    </DayStory>
    <section className="site-part" id="proba" aria-labelledby="proba-title"><div className="site-in">
      <h2 id="proba-title">Zarezerwuj wizytę na próbę</h2>
      <p className="site-lead">To strona, którą dostaną Twoi klienci. Wybierz termin i zobacz, co dzieje się dalej bez Twojego udziału.</p>
      <TryBooking trades={NEIGHBOURS.map(({ key, chip }) => ({ key, chip }))} />
    </div></section>
    <Scenes />
    <Plans />
    <section className="site-part" id="kto-czeka" aria-labelledby="waits-title"><div className="site-in">
      <h2 id="waits-title">Sprawdź, ilu klientom nie odpisałeś</h2>
      <p className="site-lead">Połącz skrzynkę e-mail. Po paru minutach widzisz, kto napisał w ostatnich 30 dniach i dalej czeka. Asystent przygotuje odpowiedzi, a Ty je czytasz i wysyłasz. Folder Wysłane też sprawdzamy, więc nie liczymy osób, którym ktoś odpisał z telefonu.</p>
      <WhoWaits />
      <p className="site-more"><a href="#zaloz-konto">Sprawdź swoją skrzynkę za darmo</a>. Niczego nie wysyłamy, a AI przeczyta wiadomości dopiero wtedy, gdy o to poprosisz.</p>
    </div></section>
    <section className="site-part" id="czas" aria-labelledby="time-title"><div className="site-in">
      <h2 id="time-title">Policz, ile godzin wraca do Ciebie</h2>
      <p className="site-lead">Ustaw suwaki na swoje liczby. Minuty liczymy tak samo jak licznik w aplikacji.</p>
      <TimeMath />
      <p className="site-more">{tidy("Do tego nieodbyte wizyty. Jedna w tygodniu po 120 zł to około 520 zł miesięcznie, a przypomnienie dzień wcześniej daje klientowi szansę odwołać ją na czas.")}</p>
    </div></section>
    <Control />
    <Trades />
    <Faq />
    <LastCall shops={STREET} chosen={FIRST} />
    <Login state={authState} access={accessState} next={next} />
  </main></TradeChoice>;
}
