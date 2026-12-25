"use client";

import "@/app/landing/landing.css";
import "@/app/onboarding/first-steps.css";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import BrandMark from "@/app/brand-mark";
import { api, errorText } from "@/app/calendar/api";
import { CopyButton } from "@/app/calendar/composer";
import { HoursEditor, hoursPayload } from "@/app/calendar/fields";
import { askServices, picked, RoomList, roomRows, ServiceList, serviceRows, setupBody, StaffList, TradePicker, type RoomRow, type ServiceRow, type StaffRow } from "@/app/calendar/setup-lists";
import WebsiteImport, { type ImportField } from "@/app/company/website-import";
import SetupHelp from "@/app/help/setup-help";
import FirmScene from "@/app/onboarding/firm-scene";
import { Field, Switch, TextField } from "@/app/ui";
import type { HoursRow } from "@/lib/booking/slots.mjs";
import type { BookingConfig } from "@/lib/booking/types";
import { hoursProblem, offerText, priceText, typicalHours } from "@/lib/company/first-steps.mjs";
import type { SiteSuggestions } from "@/lib/company/site-import.mjs";
import { tradeByKey, tradeForIndustry, tradeForName } from "@/lib/trades/presets.mjs";

export type FirstProfile = { business_name: string; industry: string; description: string; offerings: string; prices: string; additional_info: string; address: string; phone: string; business_email: string; website_url: string };
type Props = { initial: FirstProfile; savedHours: HoursRow[] | null; trial: boolean; calendar: boolean; accountEmail: string; sky: CSSProperties };
type Done = { endsAt: string | null; ready: boolean; url: string; problem: string };
const IMPORTED: ImportField[] = ["business_name", "industry", "description", "offerings", "prices", "address", "phone", "business_email", "hours"];
const DRAFT = "asystent-pierwsze-kroki";
const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
const untilLabel = (value: string) => new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(value));

/** Pierwsze kroki nowej firmy: trzy ekrany, a na końcu profil, godziny, kalendarz i strona rezerwacji są gotowe. */
export default function OnboardingWizard({ initial, savedHours, trial, calendar, accountEmail, sky }: Props) {
  const start = initial.industry ? tradeForIndustry(initial.industry).key : null;
  const [step, setStep] = useState(1), [saving, setSaving] = useState(false), [error, setError] = useState(""), [done, setDone] = useState<Done | null>(null);
  const [data, setData] = useState(initial), [key, setKey] = useState<string | null>(start), [chosen, setChosen] = useState(Boolean(start)), [other, setOther] = useState(start === "inna" ? initial.industry : "");
  const [hours, setHours] = useState<HoursRow[]>(savedHours || typicalHours(start || "inna")), [ownHours, setOwnHours] = useState(Boolean(savedHours));
  const [items, setItems] = useState<ServiceRow[]>(() => serviceRows(start || "inna")), [rooms, setRooms] = useState<RoomRow[]>(() => roomRows(start || "inna")), [staff, setStaff] = useState<StaffRow[]>([]);
  const [online, setOnline] = useState(true), [withTrial, setWithTrial] = useState(trial);
  const heading = useRef<HTMLHeadingElement>(null), restored = useRef(false);
  const trade = tradeByKey(key), stays = trade.mode === "stays", full = calendar || withTrial, patch = (values: Partial<FirstProfile>) => setData(current => ({ ...current, ...values }));

  // Szkic przeżywa odświeżenie strony i przejście do innej aplikacji w telefonie.
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DRAFT) || "null");
      if (saved?.version === 2) {
        setData(saved.data); setKey(saved.key); setChosen(saved.chosen); setOther(saved.other); setHours(saved.hours); setOwnHours(saved.ownHours);
        setItems(saved.items); setRooms(saved.rooms); setStaff(saved.staff); setOnline(saved.online); setStep(saved.step);
      }
    } catch { /* Uszkodzony szkic pomijamy. */ }
    restored.current = true;
  }, []);
  useEffect(() => {
    if (!restored.current || done) return;
    try { sessionStorage.setItem(DRAFT, JSON.stringify({ version: 2, data, key, chosen, other, hours, ownHours, items, rooms, staff, online, step })); } catch { /* Bez miejsca na szkic formularz działa dalej. */ }
  }, [data, key, chosen, other, hours, ownHours, items, rooms, staff, online, step, done]);

  const setTrade = (value: string | null) => {
    if (value === key) return;
    setKey(value); setItems(serviceRows(value || "inna")); setRooms(roomRows(value || "inna")); setStaff([]);
    if (!ownHours) setHours(typicalHours(value || "inna"));
  };
  const rename = (value: string) => { patch({ business_name: value }); setError(""); if (!chosen) setTrade(tradeForName(value)?.key || null); };
  const choose = (value: string) => { setChosen(true); setError(""); setTrade(value); };
  const go = (next: number) => { setError(""); setStep(next); window.scrollTo({ top: 0 }); requestAnimationFrame(() => heading.current?.focus({ preventScroll: true })); };
  const next = () => {
    if (step === 1) {
      if (!data.business_name.trim()) return setError("Wpisz nazwę firmy.");
      if (!key) return setError("Wybierz branżę. Jeśli żadna nie pasuje, zaznacz „Inna działalność”.");
      setChosen(true);
    }
    if (step === 2) {
      const problem = hoursProblem(hours) || (data.business_email.trim() && !isEmail(data.business_email.trim()) ? "Popraw adres e-mail firmy." : "");
      if (problem) return setError(problem);
    }
    go(step + 1);
  };

  const applySite = (values: SiteSuggestions, url: string) => {
    const { hours: found, industry, ...texts } = values;
    if (industry) { const match = tradeForIndustry(industry).key; choose(match); setOther(industry); }
    if (found) { setHours(found); setOwnHours(true); }
    patch({ ...Object.fromEntries(Object.entries(texts).filter(([name]) => name in data)), website_url: data.website_url || url });
  };
  const isFilled = (field: ImportField) => field === "hours" ? ownHours : field === "industry" ? chosen : Boolean(String(data[field as keyof FirstProfile] || "").trim());

  async function finish() {
    setSaving(true); setError("");
    const offer = stays ? { rooms: picked(rooms) } : { services: picked(items) };
    try {
      await api("POST", "/onboarding/complete", {
        ...data, business_name: data.business_name.trim(), business_email: data.business_email.trim(), industry: key === "inna" ? other.trim() : trade.name,
        offerings: data.offerings.trim() || offerText(offer).slice(0, 4000), prices: data.prices.trim() || priceText(offer).slice(0, 2000), hours: hoursPayload(hours),
      });
    } catch (caught) { setError(errorText(caught)); setSaving(false); return; }
    // Profil jest zapisany. Reszta może poczekać, więc błąd tylko opisujemy na ostatnim ekranie.
    try { sessionStorage.removeItem(DRAFT); } catch { /* Szkic zniknie z zamknięciem karty. */ }
    const result: Done = { endsAt: null, ready: false, url: "", problem: "" };
    if (withTrial) {
      try { result.endsAt = (await api<{ endsAt: string }>("POST", "/api/plans/trial")).endsAt; }
      catch (caught) { result.problem = errorText(caught); }
    }
    if (calendar || result.endsAt) {
      const open = online && (stays ? picked(rooms) : picked(items)).length > 0;
      try { const { config } = await api<{ config: BookingConfig }>("POST", "/api/booking", setupBody({ trade, online: open, services: items, rooms, staff })); result.ready = true; result.url = open ? config.bookingUrl || "" : ""; }
      catch (caught) { result.problem ||= `${errorText(caught)} Kalendarz ustawisz w zakładce Kalendarz.`; }
    }
    setDone(result); setSaving(false); window.scrollTo({ top: 0 }); requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  return <main className={`first ${done ? "is-done" : ""}`}>
    <div className="first-form">
      <header className="first-top"><span className="brand"><BrandMark /><span>Asystent AI</span></span>{!done && <p aria-live="polite">Krok {step} z 3</p>}
        {!done && <form action="/auth/signout" method="post"><button type="submit" className="text-button">Wyloguj się</button></form>}</header>

      {!done && step === 1 && <section>
        <h1 ref={heading} tabIndex={-1}>Jak nazywa się Twoja firma?</h1>
        <p className="first-lead">Trzy krótkie kroki i możesz przyjmować rezerwacje. Wszystko zmienisz później.</p>
        <TextField label="Nazwa firmy" value={data.business_name} onChange={rename} autoFocus maxLength={120} autoComplete="organization" placeholder="np. Salon fryzjerski Ania" onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); next(); } }} />
        <div className="ui-field"><span className="ui-label">Czym się zajmujesz?</span><p className="ui-hint">Od tego zależą gotowe usługi, godziny i słowa w wiadomościach.</p><TradePicker value={key} onChange={choose} /></div>
        {key === "inna" && <TextField label="Napisz to w dwóch słowach" value={other} onChange={setOther} maxLength={120} placeholder="np. kwiaciarnia" />}
        <WebsiteImport initialUrl={data.website_url} fields={IMPORTED} isFilled={isFilled} onApply={applySite} />
      </section>}

      {!done && step === 2 && <section>
        <h1 ref={heading} tabIndex={-1}>Kiedy pracujesz i jak Cię znaleźć?</h1>
        <p className="first-lead">Asystent podaje te dane klientom. Zostaw puste to, czego nie chcesz podawać.</p>
        <div className="ui-field"><span className="ui-label">{stays ? "Godziny kontaktu" : "Godziny pracy"}</span><HoursEditor value={hours} onChange={rows => { setHours(rows); setOwnHours(true); setError(""); }} /></div>
        <TextField label="Adres" value={data.address} onChange={address => patch({ address })} maxLength={500} autoComplete="street-address" placeholder="ul. Ogrodowa 5, 31-155 Kraków" />
        <div className="first-two"><TextField label="Telefon" type="tel" value={data.phone} onChange={phone => patch({ phone })} maxLength={80} autoComplete="tel" placeholder="600 100 200" />
          <div className="ui-field"><TextField label="E-mail firmy" type="email" value={data.business_email} onChange={business_email => { patch({ business_email }); setError(""); }} maxLength={254} autoComplete="email" placeholder="kontakt@firma.pl" />
            {!data.business_email && accountEmail && <button type="button" className="text-button" onClick={() => patch({ business_email: accountEmail })}>Użyj {accountEmail}</button>}</div></div>
        <Field label="Krótko o firmie" htmlFor="first-about" hint="Czym się wyróżniasz? Asystent korzysta z tego w odpowiedziach i postach."><textarea id="first-about" rows={3} maxLength={2000} value={data.description} onChange={event => patch({ description: event.target.value })} placeholder="np. Rodzinna firma z Podgórza. Doradzamy, zanim zaczniemy pracę." /></Field>
      </section>}

      {!done && step === 3 && <section>
        <h1 ref={heading} tabIndex={-1}>{stays ? "Co wynajmujesz?" : askServices(trade)}</h1>
        <p className="first-lead">{stays ? "Dodaj pokoje i domki. Goście zobaczą tylko te, które są wolne." : "Zaznacz swoje usługi. Cena może zostać pusta, wszystko zmienisz później."}</p>
        {stays ? <RoomList rows={rooms} onChange={setRooms} /> : <><ServiceList rows={items} onChange={setItems} /><StaffList trade={trade} value={staff} onChange={setStaff} /></>}
        {(data.offerings || data.prices) && <details className="first-more"><summary>Opis oferty z Twojej strony</summary>
          <Field label="Oferta" htmlFor="first-offer"><textarea id="first-offer" rows={5} maxLength={4000} value={data.offerings} onChange={event => patch({ offerings: event.target.value })} /></Field>
          <Field label="Ceny" htmlFor="first-prices"><textarea id="first-prices" rows={4} maxLength={2000} value={data.prices} onChange={event => patch({ prices: event.target.value })} /></Field></details>}
        <div className="first-switches">
          {trial && <Switch label="3 dni za darmo ze wszystkimi funkcjami" description="Zaczynają się po zapisaniu, bez karty. Potem wybierasz plan albo nic nie płacisz." checked={withTrial} onChange={setWithTrial} />}
          {full && <Switch label="Rezerwacje online" description={stays ? "Goście sami wybierają wolne noce na Twojej stronie." : "Klienci sami wybierają wolny termin na Twojej stronie."} checked={online} onChange={setOnline} />}
        </div>
      </section>}

      {done && <section>
        <h1 ref={heading} tabIndex={-1}>{done.url ? "Możesz przyjmować rezerwacje" : done.ready ? "Kalendarz jest gotowy" : "Firma zapisana"}</h1>
        {done.url ? <><p className="first-lead">Wyślij ten link {stays ? "gościom" : "klientom"} albo wklej go w opis na Facebooku. Sami wybiorą wolny termin.</p>
          <p className="first-url">{done.url.replace(/^https?:\/\//, "")}</p>
          <div className="first-row"><CopyButton text={done.url} label="Kopiuj link" /><a className="secondary-button" href={done.url} target="_blank" rel="noopener noreferrer">Zobacz stronę</a></div></>
          : <p className="first-lead">{done.ready ? `Możesz już zapisywać ${trade.words.few}. Rezerwacje online włączysz, kiedy zechcesz.` : "Profil i godziny są zapisane. Funkcje asystenta włączysz w zakładce Plany i cennik."}</p>}
        {done.problem && <p className="form-message error" role="alert">{done.problem}</p>}
        {done.ready && <div className="first-next"><h2>Jeszcze dwie rzeczy i asystent zacznie odpisywać</h2>
          <a href="/integrations#model-ai"><b>Połącz darmowe AI</b><span>Pisze odpowiedzi i posty. Zajmuje minutę.</span></a>
          <a href="/integrations"><b>Połącz pocztę albo Messengera</b><span>Wiadomości będą w jednej skrzynce, a z Twojej poczty wyjdą potwierdzenia i przypomnienia.</span></a></div>}
        {done.endsAt && <p className="first-note">Wszystkie funkcje działają za darmo do {untilLabel(done.endsAt)}.</p>}
      </section>}

      {error && <p className="form-message error" role="alert">{error}</p>}
      <footer className="first-foot">
        {done ? <><button type="button" className="primary-button" onClick={() => window.location.assign("/")}>Przejdź do aplikacji</button>{!done.ready && <Link className="secondary-button" href="/plans">Zobacz plany</Link>}</> : <>
          {step > 1 && <button type="button" className="secondary-button" disabled={saving} onClick={() => go(step - 1)}>Wstecz</button>}
          {step < 3 ? <button type="button" className="primary-button" onClick={next}>Dalej</button> : <button type="button" className="primary-button" disabled={saving} onClick={() => void finish()}>{saving ? "Zapisuję…" : withTrial ? "Zacznij 3 dni za darmo" : "Zapisz"}</button>}</>}
      </footer>
      <SetupHelp compact />
    </div>
    <FirmScene name={data.business_name} trade={key} hours={hours} open={Boolean(done)} sky={sky} />
  </main>;
}
