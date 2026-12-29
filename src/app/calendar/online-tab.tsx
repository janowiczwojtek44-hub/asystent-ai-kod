"use client";

import { useState } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import { Section, SelectCards, Switch } from "@/app/ui";
import { CopyButton } from "@/app/calendar/composer";
import DepositEffectSection from "@/app/calendar/deposit-effect";
import DepositSection from "@/app/calendar/deposit-section";
import { AutoText, Choice, type PatchSettings, type SaveConfig } from "@/app/calendar/fields";
import { ARRIVAL_FIELD, arrivalTimes } from "@/lib/booking/arrival.mjs";
import { assistantAddress } from "@/lib/booking/client-terms";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { durationLabel } from "@/lib/booking/time.mjs";
import { plain } from "@/lib/booking/slug.mjs";
import type { BookingConfig } from "@/lib/booking/types";
import type { ClientField, Trade } from "@/lib/trades/presets.mjs";

const days = (value: number) => ({ value: value * 24, label: value === 1 ? "24 godziny wcześniej" : `${value * 24} godzin wcześniej (${value} dni)` });

export default function OnlineTab({ config, trade, canManage, save, patch }: { config: BookingConfig; trade: Trade; canManage: boolean; save: SaveConfig; patch: PatchSettings }) {
  const settings = config.settings!, stays = settings.mode === "stays", w = trade.words, [fields, setFields] = useState<ClientField[]>(settings.client_fields), base = config.bookingUrl.replace(/[^/]*$/, "");
  const saveFields = (next: ClientField[]) => { setFields(next); if (next.every(field => field.label.trim())) void patch({ client_fields: next }); };
  const addField = () => setFields(current => [...current, { key: `pole_${Date.now().toString(36)}`, label: "", placeholder: "", ask_online: true }]);
  return <fieldset className="ws-main ws-body cal-settings cal-plain" disabled={!canManage}>
    <Section title="Strona rezerwacji" description={stays ? "Goście widzą wolne pokoje i rezerwują bez telefonu." : "Klienci widzą wolne terminy i zapisują się sami, także w nocy i w weekend."}>
      <Switch label={settings.online_enabled ? "Wyłącz rezerwacje online" : "Włącz rezerwacje online"} description={settings.online_enabled ? "Strona działa i przyjmuje rezerwacje." : "Strona jest teraz niewidoczna dla klientów."} checked={settings.online_enabled} onChange={online_enabled => void patch({ online_enabled })} />
      <AutoText label="Adres strony" prefix={base.replace(/^https?:\/\//, "")} maxLength={48} value={settings.slug || ""} hint="Zmiana adresu wyłącza stary link, także ten wydrukowany." onSave={slug => patch({ slug })} />
      {settings.online_enabled && <div className="cal-send"><CopyButton text={config.bookingUrl} label="Kopiuj link" /><a className="secondary-button" href={config.bookingUrl} target="_blank" rel="noopener noreferrer"><AppIcon name="eye" size={16} /><span>Zobacz stronę</span></a><Link className="secondary-button" href="/plakat"><AppIcon name="printer" size={16} /><span>Plakat z kodem QR</span></Link></div>}
      <AutoText label="Powitanie" multiline rows={2} maxLength={600} placeholder="np. Zapraszamy! Parking jest za budynkiem." value={settings.intro} onSave={intro => patch({ intro })} />
      <AutoText label="Zasady" multiline rows={3} maxLength={1500} placeholder="np. Jeśli nie możesz przyjść, odwołaj dzień wcześniej." value={settings.rules} hint="Pokażemy je przed rezerwacją i w potwierdzeniu." onSave={rules => patch({ rules })} />
    </Section>

    <Section title="Jak przyjmować rezerwacje">
      <SelectCards label="Po rezerwacji" value={settings.auto_confirm ? "auto" : "ask"} onChange={value => void patch({ auto_confirm: value === "auto" })} options={[
        { value: "auto", title: "Od razu w kalendarzu", description: "Termin jest zajęty, a klient dostaje potwierdzenie." },
        { value: "ask", title: "Najpierw potwierdzam", description: "Termin czeka na Twoją zgodę. Klient dowie się, gdy klikniesz Potwierdź." },
      ]} />
      <div className="cal-grid-2">
        <Choice label="Najpóźniej" hint="Ile czasu potrzebujesz przed terminem." value={settings.lead_time_min} options={[0, 30, 60, 120, 180, 240, 480, 720, 1440, 2880, 4320, 10080].map(value => ({ value, label: value ? value < 1440 ? `${durationLabel(value)} przed` : value === 1440 ? "Dzień wcześniej" : `${value / 1440} dni wcześniej` : "Do ostatniej chwili" }))} onChange={lead_time_min => void patch({ lead_time_min })} />
        <Choice label="Najdalej" hint="Jak daleko w przód można rezerwować." value={settings.horizon_days} options={[7, 14, 30, 60, 90, 180, 365].map(value => ({ value, label: value === 365 ? "Rok naprzód" : `${value} dni naprzód` }))} onChange={horizon_days => void patch({ horizon_days })} />
        <Choice label="Klient sam odwoła lub zmieni" hint="Później musi się z Tobą skontaktować." value={settings.cancel_window_h} options={[{ value: 0, label: "Do ostatniej chwili" }, { value: 2, label: "2 godziny wcześniej" }, { value: 6, label: "6 godzin wcześniej" }, { value: 12, label: "12 godzin wcześniej" }, days(1), days(2), days(3), days(7)]} onChange={cancel_window_h => void patch({ cancel_window_h })} />
      </div>
      {!stays && config.resources.length > 1 && trade.staff.kind === "person" && <Switch label={`Klient wybiera ${trade.staff.acc}`} description="Bez tego przydzielimy kogoś wolnego." checked={settings.choose_resource} onChange={choose_resource => void patch({ choose_resource })} />}
    </Section>

    {settings.online_enabled && <Section title="Asystenci AI klientów" description="Klient mówi swojemu asystentowi AI „umów mnie na czwartek”, a termin wpada do Twojego kalendarza.">
      <Switch label={settings.ai_booking ? "Wyłącz rezerwacje przez asystentów AI" : "Włącz rezerwacje przez asystentów AI"} description={settings.ai_booking ? "Asystent widzi to samo co strona rezerwacji. Zapisuje termin dopiero po zgodzie klienta." : "Asystent zobaczy to samo co strona rezerwacji i zapisze termin po zgodzie klienta."} checked={settings.ai_booking} onChange={ai_booking => void patch({ ai_booking })} />
      {settings.ai_booking && <>
        <div className="cal-send"><CopyButton text={assistantAddress(config.bookingUrl)} label="Kopiuj adres dla asystenta" /><CopyButton text={`Umów się u nas przez swojego asystenta AI. Dodaj w nim łącznik (MCP) o adresie ${assistantAddress(config.bookingUrl)}, a potem napisz: „Umów mnie: ${config.bookingUrl}”.`} label="Kopiuj instrukcję dla klientów" /></div>
        <p className="ui-hint">Działa z asystentami, do których można dodać własny łącznik (MCP). Klient dodaje adres raz, potem wystarczy link do Twojej strony. Instrukcja jest też na stronie rezerwacji, a takie wizyty zobaczysz w Statystykach jako „Asystenci AI klientów”.</p>
      </>}
    </Section>}

    {stays && <Section title="Godzina przyjazdu" description="Wiesz, o której będzie każdy z gości, bez dzwonienia i czekania cały dzień.">
      <Switch label="Pytaj gości o godzinę przyjazdu" description={settings.ask_arrival ? "Gość musi wybrać godzinę przy rezerwacji. Dostanie ją w potwierdzeniu i sam ją poprawi, gdy coś się zmieni." : "Gość wybierze godzinę przy rezerwacji, a Ty zobaczysz ją w kalendarzu."} checked={settings.ask_arrival} onChange={ask_arrival => void patch({ ask_arrival })} />
      {settings.ask_arrival && <>
        <div className="cal-grid-2">
          <Choice label="Najpóźniejszy przyjazd" hint={`Goście wybiorą godzinę od ${settings.checkin_time.slice(0, 5)}, co pół godziny.`} value={settings.arrival_until.slice(0, 5)} options={arrivalTimes({ checkin_time: settings.checkin_time, arrival_until: "23:30" }).map(value => ({ value, label: value }))} onChange={arrival_until => void patch({ arrival_until })} />
          <AutoText label="Telefon, gdy coś się zmieni" type="tel" maxLength={30} placeholder={config.business.phone ? formatPhone(config.business.phone) : "np. 600 100 200"} value={settings.arrival_phone ? formatPhone(settings.arrival_phone) : ""} hint={config.business.phone ? "Puste pole: telefon z profilu firmy." : "Goście zobaczą go przy godzinie i w wiadomościach."} onSave={arrival_phone => patch({ arrival_phone })} />
        </div>
        <p className="ui-hint">{config.mailboxes.length ? "Potwierdzenie z godziną wychodzi e-mailem. Do gości bez e-maila wyślesz gotowego SMS-a z karty pobytu." : <>Gotowego SMS-a z godziną wyślesz z karty pobytu. Żeby potwierdzenia wychodziły same e-mailem, <Link href="/integrations">połącz skrzynkę</Link>.</>}</p>
      </>}
    </Section>}

    <DepositSection config={config} trade={trade} save={save} />
    <DepositEffectSection settings={settings} patch={patch} />

    <Section title="O co pytać klienta" description={`Te pola są w karcie klienta. Zaznaczone pokażemy też przy rezerwacji online.`}>
      <div className="cal-fields">{fields.map((field, index) => settings.ask_arrival && field.key === ARRIVAL_FIELD ? null : <div key={field.key}>
        <input aria-label="Nazwa pola" maxLength={40} placeholder="Nazwa, np. Rasa" value={field.label} onChange={event => setFields(current => current.map((item, position) => position === index ? { ...item, label: event.target.value } : item))} onBlur={() => saveFields(fields)} />
        <input aria-label="Podpowiedź" maxLength={60} placeholder="podpowiedź" value={field.placeholder} onChange={event => setFields(current => current.map((item, position) => position === index ? { ...item, placeholder: event.target.value } : item))} onBlur={() => saveFields(fields)} />
        <label><input type="checkbox" checked={field.ask_online} onChange={event => saveFields(fields.map((item, position) => position === index ? { ...item, ask_online: event.target.checked } : item))} /> online</label>
        <button type="button" className="text-button" aria-label={`Usuń pole ${plain(field.label)}`} onClick={() => saveFields(fields.filter((_, position) => position !== index))}>Usuń</button>
      </div>)}</div>
      {fields.length < 6 && <button type="button" className="text-button" onClick={addField}><AppIcon name="add" size={16} /><span>Dodaj pole</span></button>}
      <p className="ui-hint">Nie pytaj o zdrowie. Takie dane wymagają osobnej zgody i ochrony. {w.nom === "pobyt" ? "" : "Imię, telefon i e-mail zbieramy zawsze."}</p>
    </Section>
  </fieldset>;
}
