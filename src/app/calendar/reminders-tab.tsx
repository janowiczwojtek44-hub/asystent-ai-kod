"use client";

import { useState } from "react";
import Link from "next/link";
import { Section, Switch } from "@/app/ui";
import { Segmented } from "@/app/ui/sheet";
import { AutoText, Choice, type PatchSettings } from "@/app/calendar/fields";
import { clientEmail, clientSms, type VisitMessageData } from "@/lib/booking/messages.mjs";
import { addDays, atWarsaw, dayKey, durationLabel, weekdayOf } from "@/lib/booking/time.mjs";
import type { BookingConfig, MailChannel } from "@/lib/booking/types";
import type { Trade } from "@/lib/trades/presets.mjs";

const CHANNEL: Record<MailChannel, string> = { gmail: "Gmail", other_email: "poczta przez przekierowanie", imap_email: "poczta firmowa" };
type Preview = "confirm" | "remind_day" | "offer" | "review" | "recall" | "sms";

/** Przykładowa wizyta do podglądu: prawdziwa usługa i dane firmy, zmyślony klient. */
function sample(config: BookingConfig, trade: Trade, now: Date): VisitMessageData {
  const settings = config.settings!, stays = settings.mode === "stays", service = config.services.find(item => item.is_active), room = config.resources.find(item => item.kind === "room"), person = config.resources.find(item => item.kind === "person");
  let day = addDays(dayKey(now), 1);
  while (weekdayOf(day) === 7) day = addDays(day, 1);
  const start = atWarsaw(day, stays ? 900 : 840), minutes = service?.duration_min || 60;
  return {
    visit: stays ? { kind: "stay", status: "booked", title: "", startsAt: start.toISOString(), endsAt: atWarsaw(addDays(day, 2), 660).toISOString(), people: 2, priceGr: room?.price_gr ? room.price_gr * 2 : null, clientName: "Anna", resource: room?.name || "Domek", resourceKind: "room", arrival: settings.ask_arrival ? "18:30" : null }
      : { kind: "visit", status: "booked", title: service?.name || trade.services[0]?.name || "Wizyta", startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60000).toISOString(), people: 1, priceGr: service?.price_gr ?? null, address: service?.place === "client" ? "ul. Przykładowa 5" : "", clientName: "Anna", place: service?.place || "onsite", prepNote: service?.prep_note || "", resource: person?.name || null, resourceKind: person ? "person" : null },
    settings: { trade: settings.trade, slug: settings.online_enabled ? settings.slug : null, cancelWindowH: settings.cancel_window_h, signature: settings.signature, rules: settings.rules, askArrival: settings.ask_arrival, arrivalPhone: settings.arrival_phone },
    business: { name: config.business.name, address: config.business.address, phone: config.business.phone, reviewUrl: config.business.reviewUrl },
  };
}

export default function RemindersTab({ config, trade, now, canManage, patch }: { config: BookingConfig; trade: Trade; now: Date; canManage: boolean; patch: PatchSettings }) {
  const settings = config.settings!, w = trade.words, [preview, setPreview] = useState<Preview>("remind_day"), mail = config.mailboxes.length > 0, off = !mail || !canManage;
  const link = `${config.bookingUrl.split("/r/")[0]}/wizyta/…`, data = sample(config, trade, now), options = { now, visitUrl: link, bookingUrl: settings.online_enabled ? config.bookingUrl : "" };
  // Wolny termin jest zawsze wcześniejszy niż ten, który klient już ma.
  const later = (iso: string) => new Date(Date.parse(iso) + 7 * 86400000).toISOString();
  const email = preview === "sms" ? null : preview === "offer" ? clientEmail("offer", { ...data, visit: { ...data.visit, startsAt: later(data.visit.startsAt), endsAt: later(data.visit.endsAt) } }, { ...options, freeAt: data.visit.startsAt, freeTo: data.visit.endsAt }) : clientEmail(preview, data, options);
  return <div className="ws-split is-side is-half">
    <div className="ws-main ws-body cal-settings">
      {mail ? <Section title="Skrzynka do wysyłki" description="Klient dostanie wiadomość z Twojego adresu, więc może po prostu odpisać.">
        {config.mailboxes.length > 1 ? <fieldset className="cal-plain" disabled={!canManage}><Choice label="Wysyłaj z" value={settings.mail_channel || config.mailboxes[0].channel} options={config.mailboxes.map(box => ({ value: box.channel, label: `${box.account || CHANNEL[box.channel]} (${CHANNEL[box.channel]})` }))} onChange={mail_channel => void patch({ mail_channel })} /></fieldset> : <p className="cal-mailbox">{config.mailboxes[0].account || CHANNEL[config.mailboxes[0].channel]}</p>}
      </Section> : <div className="ws-alert"><p><strong>Połącz skrzynkę, żeby przypomnienia wychodziły same.</strong> Do tego czasu kalendarz podpowie Ci gotowe SMS-y do wysłania z telefonu.</p><Link className="primary-button" href="/integrations">Połącz pocztę</Link></div>}

      <Section title="Do klienta">
        <Switch label="Potwierdzenie po zapisaniu" description={settings.mode === "stays" ? "Daty, nocleg i link, którym gość może odwołać pobyt." : `Data, miejsce i link do zmiany ${w.gen === "wizyty" ? "terminu" : "rezerwacji"}.`} disabled={off} checked={settings.confirm_email} onChange={confirm_email => { setPreview("confirm"); void patch({ confirm_email }); }} />
        <Switch label="Przypomnienie dzień wcześniej" description="Klient potwierdza jednym kliknięciem albo od razu zwalnia termin." disabled={!canManage} checked={settings.remind_day} onChange={remind_day => { setPreview("remind_day"); void patch({ remind_day }); }} />
        {settings.remind_day && <fieldset className="cal-plain cal-nested" disabled={off}><Choice label="O której" value={settings.remind_day_hour} options={Array.from({ length: 14 }, (_, index) => ({ value: index + 7, label: `${index + 7}:00` }))} onChange={remind_day_hour => void patch({ remind_day_hour })} /></fieldset>}
        <Switch label="Przypomnienie tuż przed" description="Krótka wiadomość tego samego dnia." disabled={off} checked={settings.remind_soon} onChange={remind_soon => void patch({ remind_soon })} />
        {settings.remind_soon && <fieldset className="cal-plain cal-nested" disabled={off}><Choice label="Ile wcześniej" value={settings.remind_soon_min} options={[30, 60, 90, 120, 180, 240, 360].map(value => ({ value, label: durationLabel(value) }))} onChange={remind_soon_min => void patch({ remind_soon_min })} /></fieldset>}
        {settings.mode === "visits" && <Switch label="Wolny termin po odwołanej wizycie" description="Kto zaznaczył „Chcę wcześniejszy termin”, dostaje e-mail z linkiem. Kto pierwszy kliknie, ten ma." disabled={off} checked={settings.fill_gaps} onChange={fill_gaps => { setPreview("offer"); void patch({ fill_gaps }); }} />}
        <Switch label="Prośba o opinię w Google" description={config.business.reviewUrl ? `Dzień po ${settings.mode === "stays" ? "pobycie" : "wizycie"}, najwyżej raz na pół roku, tylko do osób, które się zgodziły.` : <>Najpierw dodaj link do opinii w <Link href="/company">profilu firmy</Link>.</>} disabled={off || !config.business.reviewUrl} checked={settings.ask_review && Boolean(config.business.reviewUrl)} onChange={ask_review => { setPreview("review"); void patch({ ask_review }); }} />
        <Switch label={`Zaproszenie na ${w.next}`} description="Po czasie ustawionym przy usłudze, tylko do osób, które się zgodziły." disabled={off} checked={settings.recall} onChange={recall => { setPreview("recall"); void patch({ recall }); }} />
        <fieldset className="cal-plain" disabled={!canManage}><AutoText label="Podpis" multiline rows={2} maxLength={300} placeholder={`${config.business.name || "Nazwa firmy"}${config.business.phone ? `\ntel. ${config.business.phone}` : ""}`} value={settings.signature} onSave={signature => patch({ signature })} /></fieldset>
      </Section>

      <Section title="Do Ciebie">
        <Switch label="Nowe, zmienione i odwołane rezerwacje" description="E-mail, gdy klient coś zrobi sam na stronie." disabled={off} checked={settings.notify_owner} onChange={notify_owner => void patch({ notify_owner })} />
        <Switch label="Plan dnia rano" description="Lista na dziś z telefonami i adresami, zanim otworzysz aplikację." disabled={off} checked={settings.brief} onChange={brief => void patch({ brief })} />
        {settings.brief && <fieldset className="cal-plain cal-nested" disabled={off}><Choice label="O której" value={settings.brief_hour} options={[5, 6, 7, 8, 9, 10, 11].map(value => ({ value, label: `${value}:00` }))} onChange={brief_hour => void patch({ brief_hour })} /></fieldset>}
        <fieldset className="cal-plain" disabled={!canManage}><AutoText label="Na jaki adres" type="email" maxLength={320} placeholder={config.business.email || "twoj@adres.pl"} value={settings.notify_email} onSave={notify_email => patch({ notify_email })} /></fieldset>
      </Section>
    </div>

    <aside className="ws-side cal-preview" aria-label="Podgląd wiadomości">
      <Segmented label="Która wiadomość" value={preview} options={[{ value: "confirm", label: "Potwierdzenie" }, { value: "remind_day", label: "Przypomnienie" }, ...(settings.mode === "visits" ? [{ value: "offer" as const, label: "Wolny termin" }] : []), { value: "sms", label: "SMS" }, { value: "review", label: "Opinia" }, { value: "recall", label: "Powrót" }]} onChange={setPreview} />
      {email ? <article><header><small>Temat</small><strong>{email.subject}</strong></header><p>{email.body}</p></article> : <article className="is-sms"><p>{clientSms("remind", data, options)}</p></article>}
      <p className="ui-hint">{preview === "sms" ? "SMS wysyłasz jednym kliknięciem, ze swojego numeru. To nic nie kosztuje poza Twoim abonamentem." : "Podgląd na zmyślonym kliencie, z Twoimi ustawieniami."}</p>
    </aside>
  </div>;
}
