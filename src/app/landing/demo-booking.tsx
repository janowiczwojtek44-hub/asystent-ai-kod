"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import BookingPage from "@/app/booking/booking-page";
import type { BookingRequest } from "@/app/booking/contact-step";
import Glyph from "@/app/booking/glyph";
import { Identity } from "@/app/booking/identity";
import { demoAfter, demoAnswers, demoConfig, type DemoAfter, type DemoLetter } from "@/lib/booking/demo.mjs";
import { publicPage } from "@/lib/booking/public-page";
import { TRIAL_DAYS } from "@/lib/ai/allowance-view.mjs";
import { tradeByKey } from "@/lib/trades/presets.mjs";

const CONTACT = { name: "Karolina Maj", phone: "600 100 200", email: "karolina@example.com", marketing: true };

function Letter({ letter, lines = 4 }: { letter: DemoLetter; lines?: number }) {
  return <div className="after-letter"><b>{letter.subject}</b>{letter.lines.slice(1, 1 + lines).map(line => <p key={line}>{line}</p>)}</div>;
}

/** Strona właściciela: co dzieje się po rezerwacji. Przed rezerwacją zapowiedź, po niej prawdziwe terminy i treści. */
function Owner({ after, words, stays }: { after: DemoAfter | null; words: { nom: string; fresh: string; next: string }; stays: boolean }) {
  const steps = [
    { when: "Od razu", title: `${words.nom.charAt(0).toUpperCase()}${words.nom.slice(1)} jest w kalendarzu`, plan: "Zajęty termin znika ze strony, a klient trafia do kartoteki razem z telefonem i notatką.",
      body: after && <div className="after-day"><small>{[after.when.split(", ").slice(0, 2).join(", ").replace(/, \d+:\d+$/, ""), after.calendarOf].filter(Boolean).join(", ")}</small><ul>{after.calendar.map((item, index) => <li key={index} className={item.fresh ? "is-fresh" : ""}><b>{item.time}</b><span>{item.title}<small>{item.who}</small></span>{item.fresh && <em>{words.fresh.split(" ")[0].toLowerCase()}</em>}</li>)}</ul></div> },
    { when: "Od razu", title: "Klient dostaje potwierdzenie", plan: `E-mail ze szczegółami i linkiem, którym ${stays ? "odwoła pobyt" : "zmieni albo odwoła termin"}.`,
      body: after && (after.confirm ? <Letter letter={after.confirm} lines={5} /> : <p>Klient nie podał e-maila. Potwierdzenie wysyłasz SMS-em, treść jest gotowa.</p>) },
    { when: after?.remind ? after.remind.at : "Dzień wcześniej", title: "Klient dostaje przypomnienie", plan: "Dzień wcześniej o 17:00. Potwierdza jednym kliknięciem albo daje znać, że nie przyjdzie.",
      body: after && (after.remind ? <Letter letter={after.remind} lines={1} /> : after.sms ? <div className="after-letter"><b>SMS gotowy do wysłania z Twojego telefonu</b><p>{after.sms}</p></div> : <p>Do tego terminu zostało mało czasu, więc wystarczy samo potwierdzenie.</p>) },
    { when: stays ? "Po pobycie" : "Po wizycie", title: "Prośba o opinię w Google", plan: "Dwie godziny po zakończeniu. Tylko do osób, które się na to zgodziły.",
      body: after && (after.marketing ? <Letter letter={after.review} lines={1} /> : <p>Bez zgody klienta o nic nie prosimy.</p>) },
    ...(stays ? [] : [{ when: after?.invite && after.marketing ? after.invite.at : "Po kilku tygodniach", title: `Zaproszenie na ${words.next}`, plan: "Gdy zbliża się pora na następny raz. Również tylko za zgodą.",
      body: after && (!after.marketing ? <p>Bez zgody klienta nie zapraszamy.</p> : after.invite ? <Letter letter={after.invite} lines={1} /> : <p>Dla tej usługi zaproszenie nie jest potrzebne.</p>) }]),
  ];
  return <div className={`after ${after ? "is-done" : ""}`} aria-live="polite">
    <h3>{after ? "A to stało się u Ciebie" : "A to stanie się u Ciebie"}</h3>
    <ol>{steps.map((step, index) => <li key={`${index}${after ? "+" : ""}`} style={{ "--i": index } as React.CSSProperties}><p className="after-when">{step.when}</p><div><h4>{step.title}</h4>{step.body || <p>{step.plan}</p>}</div></li>)}</ol>
    <p className="after-foot">Przypomnienia, opinie i zaproszenia włączasz osobno, każde jednym przełącznikiem.</p>
    {after && <div className="after-join"><p><b>Tak samo może być u Ciebie.</b> {TRIAL_DAYS} dni za darmo, bez karty.</p><a className="primary-button" href="#zaloz-konto">Załóż konto</a></div>}
  </div>;
}

/** Rezerwacja na próbę: po lewej prawdziwa strona rezerwacji z przykładową firmą, po prawej to, co widzi właściciel. */
export default function DemoBooking({ trade }: { trade: string }) {
  const [now] = useState(() => new Date()), [after, setAfter] = useState<DemoAfter | null>(null), [round, setRound] = useState(0), frame = useRef<HTMLDivElement>(null), owner = useRef<HTMLDivElement>(null);
  const { page, source } = useMemo(() => {
    const config = demoConfig(trade, now), stays = config.settings!.mode === "stays";
    return { page: publicPage(config), source: { ...demoAnswers(config, now), contact: stays ? { ...CONTACT, name: "Rodzina Majów" } : CONTACT, book: (request: BookingRequest) => setAfter(demoAfter(config, request, new Date())) } };
  }, [trade, now]);

  useEffect(() => { frame.current?.scrollTo({ top: 0 }); }, [after]);

  return <div className="demo">
    <div className="demo-phone" ref={frame}>
      {after ? <div className="book is-preview demo-done"><Identity company={page} day={after.day} minutes={after.minutes} heading={false} />
        <div className="demo-ok"><span><Glyph name="check" size={22} /></span><h3>Termin jest Twój</h3><p><b>{after.title}</b>{after.when}</p>
          <p>Klient dostaje taki sam widok z linkiem. Może z niego {page.stays ? "odwołać pobyt" : "zmienić lub odwołać termin"} albo zapisać go w kalendarzu telefonu.</p>
          <div className="demo-next"><a className="primary-button" href="#zaloz-konto">Chcę tak u siebie</a>
            <button type="button" className="secondary-button demo-look" onClick={() => owner.current?.scrollIntoView({ block: "start", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}>Zobacz, co widzisz Ty</button>
            <button type="button" className="secondary-button" onClick={() => { setAfter(null); setRound(round + 1); }}>Zacznij od nowa</button></div></div></div>
        : <BookingPage key={round} page={page} nowIso={now.toISOString()} preview source={source} />}
    </div>
    <div className="demo-owner" ref={owner}><Owner after={after} words={tradeByKey(trade).words} stays={page.stays} /></div>
  </div>;
}
