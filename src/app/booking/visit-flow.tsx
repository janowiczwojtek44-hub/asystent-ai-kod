"use client";

import { useCallback, useState } from "react";
import { Stepper } from "@/app/ui";
import ContactStep, { EMPTY_CONTACT, type BookingRequest, type Contact } from "@/app/booking/contact-step";
import { depositAsk } from "@/app/booking/deposit-note";
import { Mini, OfferDetails, Option } from "@/app/booking/offer-view";
import Step from "@/app/booking/step";
import { ask, send, useFreeDays } from "@/app/booking/use-free-days";
import WhenVisit, { type Moment } from "@/app/booking/when-visit";
import { depositWords, type DepositKind } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/money.mjs";
import { addDays, durationLabel, formatDay, minutesOfDay, relativeDay } from "@/lib/booking/time.mjs";
import type { BookingSource, PublicDay, PublicPage, PublicService, PublicSlot } from "@/lib/booking/public-page";
import { factLine, hasDetails } from "@/lib/booking/showcase.mjs";

const priceOf = (service: PublicService) => service.priceGr ? `${service.priceFrom ? "od " : ""}${money(service.priceGr)}` : "";
const placeOf = (service: PublicService) => service.place === "client" ? "dojeżdżamy do Ciebie" : service.place === "remote" ? "zdalnie" : "";
const factsOf = (service: PublicService, kind?: DepositKind) => factLine([durationLabel(service.minutes), placeOf(service), service.seats > 1 ? `grupa do ${service.seats} osób` : "", service.depositGr ? `${depositWords(kind).nom} ${money(service.depositGr)}` : ""]);

/** Rezerwacja wizyty: usługa, termin, dane. */
export default function VisitFlow({ page, today, preview, source, onMoment }: { page: PublicPage; today: string; preview: boolean; source?: BookingSource<BookingRequest>; onMoment: (moment: Moment | null, sure: boolean) => void }) {
  // Do restauracji rzadko idzie się w pojedynkę, więc zaczynamy od dwóch osób.
  const tables = page.trade === "gastronomia", usual = tables ? 2 : 1;
  const only = page.services.length === 1 ? page.services[0].id : "";
  const [serviceId, setServiceId] = useState(only), [personId, setPersonId] = useState(""), [people, setPeople] = useState(usual), [picked, setPicked] = useState<{ day: string; slot: PublicSlot } | null>(null);
  const [form, setForm] = useState<Contact>({ ...EMPTY_CONTACT, ...source?.contact }), [notice, setNotice] = useState(""), [moved, setMoved] = useState(false), [seen, setSeen] = useState<PublicService | null>(null);
  const service = page.services.find(item => item.id === serviceId) || null, person = service?.people.find(item => item.id === personId) || null;
  const serviceKey = service?.id || "", personKey = person?.id || "", count = service && service.maxPeople > 1 ? Math.min(people, service.maxPeople) : 1;
  const load = useCallback(async (from: string, days: number) => {
    if (source) return source.days({ service: serviceKey, resource: personKey, people: count, from, days });
    const query = new URLSearchParams({ service: serviceKey, from, days: String(days), people: String(count), ...(personKey ? { resource: personKey } : {}), ...(preview ? { online: "1" } : {}) });
    return (await ask<{ days: PublicDay[] }>(`${preview ? "/api/visits/free" : `/api/public/booking/${page.slug}`}?${query}`)).days;
  }, [serviceKey, personKey, count, preview, page.slug, source]);
  const free = useFreeDays(service ? load : null, today, page.horizonDays);

  const choose = (id: string) => { setSeen(null); setServiceId(id); setPersonId(""); setPeople(usual); setPicked(null); setNotice(""); setMoved(true); onMoment(null, true); };
  const pick = (day: string, slot: PublicSlot) => { setPicked({ day, slot }); setNotice(""); setMoved(true); onMoment({ day, minutes: minutesOfDay(slot.start) }, true); };
  const reopen = () => { setPicked(null); onMoment(null, true); };

  async function book() {
    if (!service || !picked) return;
    const request: BookingRequest = { kind: "visit", serviceId: service.id, resourceId: person?.id || null, start: picked.slot.start, people: count, deposit: service.depositGr, ...form };
    if (source) { source.book(request); return; }
    try {
      const { path } = await send<{ path: string }>(`/api/public/booking/${page.slug}`, request);
      window.location.assign(path);
      await new Promise(() => undefined); // przycisk zostaje zajęty do otwarcia strony wizyty
    } catch (problem) {
      if (!(problem as { taken?: boolean }).taken) throw problem;
      setNotice((problem as Error).message); reopen(); free.reload();
    }
  }

  if (!page.services.length) return <div className="book-none"><p>Nie ma tu jeszcze usług do rezerwacji. Zadzwoń, a umówimy się bez strony.</p></div>;
  return <>
    {service ? <Step title={tables ? "Twój wybór" : "Usługa"} summary={service.name} detail={<>{factLine([factsOf(service, page.deposit?.kind), priceOf(service)])}{hasDetails(service) && <button type="button" className="text-button book-step-more" onClick={() => setSeen(service)}>Zobacz szczegóły</button>}</>} onChange={only ? undefined : () => { setServiceId(""); reopen(); }}>{null}</Step>
      : <Step title={tables ? "Co chcesz zarezerwować?" : "Wybierz usługę"} follow={moved}><div className="book-options">{page.services.map(item => <Option key={item.id} item={item} facts={factsOf(item, page.deposit?.kind)} price={priceOf(item)} onPick={() => choose(item.id)} onDetails={() => setSeen(item)} />)}</div></Step>}

    {service && (picked ? <Step title="Termin" summary={`${relativeDay(picked.day, today)}, ${picked.slot.label}`} detail={[person?.name, count > 1 ? `${count} os.` : ""].filter(Boolean).join(", ")} onChange={reopen}>{null}</Step>
      : <Step title="Wybierz termin" follow={moved}>
        {notice && <p className="form-message error" role="alert">{notice}</p>}
        {service.maxPeople > 1 && <Stepper label="Ile osób przyjdzie?" value={count} onChange={value => { setPeople(value); setNotice(""); }} min={1} max={service.maxPeople} />}
        {service.people.length > 0 && <div className="book-people" role="group" aria-label={page.staffLabel}>{[{ id: "", name: "Ktokolwiek wolny", photo: null }, ...service.people].map(item => <button key={item.id} type="button" className={personId === item.id ? "is-on" : ""} aria-pressed={personId === item.id} onClick={() => setPersonId(item.id)}>{item.photo && <Mini photo={item.photo} />}{item.name}</button>)}</div>}
        {person?.description && <p className="book-person book-pre">{person.description}</p>}
        <WhenVisit key={`${serviceKey}|${personKey}|${count}`} free={free} today={today} value={null} group={service.seats > 1} onPick={pick} onPreview={moment => onMoment(moment, false)} />
      </Step>)}

    {service && picked && <Step title="Twoje dane" follow={moved}>
      <ContactStep page={page} today={today} form={form} setForm={setForm} askAddress={service.place === "client"} askEarlier={picked.day > addDays(today, 1)} deposit={depositAsk(page, service.depositGr, picked.slot.start, today, service.priceFrom ? null : service.priceGr)} preview={preview} demo={Boolean(source)} onSubmit={book}
        button={`${page.autoConfirm ? "Rezerwuję" : "Poproś o termin"} ${formatDay(picked.day, "date")}, ${picked.slot.label}`} />
    </Step>}
    {seen && <OfferDetails item={seen} facts={factsOf(seen, page.deposit?.kind)} price={priceOf(seen)} action={seen.id === serviceId ? "Wróć do rezerwacji" : tables ? "Wybierz" : "Wybierz termin"} onAction={() => seen.id === serviceId ? setSeen(null) : choose(seen.id)} onClose={() => setSeen(null)} />}
  </>;
}
