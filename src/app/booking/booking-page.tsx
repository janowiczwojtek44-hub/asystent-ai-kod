"use client";

import { useRef, useState } from "react";
import { DepositRules } from "@/app/booking/deposit-note";
import { Identity } from "@/app/booking/identity";
import { guests, OfferDetails, RoomCards } from "@/app/booking/offer-view";
import StayFlow from "@/app/booking/stay-flow";
import { showStep } from "@/app/booking/step";
import VisitFlow from "@/app/booking/visit-flow";
import type { Moment } from "@/app/booking/when-visit";
import { dayKey, minutesLabel, minutesOfDay, relativeDay } from "@/lib/booking/time.mjs";
import type { BookingRequest } from "@/app/booking/contact-step";
import { changeDeadline } from "@/lib/booking/client-terms";
import { money } from "@/lib/booking/money.mjs";
import type { BookingSource, PublicPage, PublicRoom } from "@/lib/booking/public-page";
import { hasDetails } from "@/lib/booking/showcase.mjs";

/** Strona rezerwacji. Niebo u góry idzie za wybraną godziną. `preview`: podgląd właściciela, nic się nie zapisuje. `source`: firma przykładowa. */
export default function BookingPage({ page, nowIso, preview = false, source }: { page: PublicPage; nowIso: string; preview?: boolean; source?: BookingSource<BookingRequest> }) {
  const today = dayKey(nowIso), now: Moment = { day: today, minutes: minutesOfDay(nowIso) }, [sure, setSure] = useState<Moment | null>(null), [hover, setHover] = useState<Moment | null>(null);
  const shown = hover || sure || now, onMoment = (moment: Moment | null, certain: boolean) => { if (certain) { setSure(moment); setHover(null); } else setHover(moment); };
  // Nocleg z opisem albo zdjęciami: gość najpierw ogląda pokoje i może wybrać konkretny, zanim poda daty.
  const [seen, setSeen] = useState<PublicRoom | null>(null), [wanted, setWanted] = useState(page.rooms.length === 1 ? page.rooms[0].id : ""), root = useRef<HTMLDivElement>(null);
  const want = (room: PublicRoom) => {
    setSeen(null); setWanted(room.id);
    // Ten sam pokój drugi raz: nic się nie zmienia, więc sami wracamy do kroku, na którym gość skończył.
    if (room.id === wanted) window.setTimeout(() => { const heading = root.current?.querySelector<HTMLElement>(".book-step:not(.is-done) h2"); if (heading) showStep(heading); });
  };
  return <div ref={root} className={`book ${preview ? "is-preview" : ""}`}>
    <Identity company={page} day={shown.day} minutes={shown.minutes} heading={!preview} label={hover || sure ? `${relativeDay(shown.day, today)}, ${minutesLabel(shown.minutes)}` : undefined}>{page.intro && <p className="book-intro">{page.intro}</p>}</Identity>
    {page.stays && page.rooms.some(hasDetails) && <RoomCards rooms={page.rooms} onOpen={setSeen} />}
    {seen && <OfferDetails item={seen} facts={guests(seen.capacity)} price={seen.priceGr ? `${money(seen.priceGr)} za noc` : ""} action="Sprawdź wolne terminy" onAction={() => want(seen)} onClose={() => setSeen(null)} />}
    <div className="book-body">
      <div className="book-main">{page.stays ? <StayFlow page={page} today={today} preview={preview} source={source} onMoment={onMoment} wanted={wanted} onWanted={setWanted} /> : <VisitFlow page={page} today={today} preview={preview} source={source} onMoment={onMoment} />}</div>
      <aside className="book-side">
        {page.opening.length > 0 && <section><h2>Godziny otwarcia</h2><dl>{page.opening.map(line => <div key={line.days}><dt>{line.days}</dt><dd>{line.time}</dd></div>)}</dl></section>}
        <DepositRules page={page} />
        <section><h2>Zmiana planów</h2><p>Dostaniesz link, którym {page.stays ? "odwołasz pobyt" : "zmienisz albo odwołasz termin"}, {changeDeadline(page.cancelWindowH)}.</p></section>
        {page.rules && <section><h2>Zasady</h2><p className="book-pre">{page.rules}</p></section>}
        {page.assistantUrl && <section><h2>Masz asystenta AI?</h2><p>Może zarezerwować za Ciebie. Dodaj w nim łącznik (MCP) o adresie <code>{page.assistantUrl}</code>, a potem podaj mu link do tej strony i napisz, kiedy chcesz przyjść.</p></section>}
      </aside>
    </div>
  </div>;
}
