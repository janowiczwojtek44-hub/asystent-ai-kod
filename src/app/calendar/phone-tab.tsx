"use client";

import { useState } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import CalendarWorkspace from "@/app/calendar/calendar-workspace";
import { CopyButton } from "@/app/calendar/composer";
import type { SaveConfig } from "@/app/calendar/fields";
import { Section } from "@/app/ui";
import QrCode from "@/app/ui/qr-code";
import type { BookingConfig } from "@/lib/booking/types";
import { upper } from "@/lib/booking/view";
import type { TradeWords } from "@/lib/trades/presets.mjs";

/** Wizyty w kalendarzu telefonu (subskrypcja ICS) i podgląd Kalendarza Google. */
export default function PhoneTab({ config, words, canManage, organizationId, save }: { config: BookingConfig; words: TradeWords; canManage: boolean; organizationId: string; save: SaveConfig }) {
  const [renewing, setRenewing] = useState(false), [code, setCode] = useState(false), webcal = config.feedUrl.replace(/^https?:/, "webcal:");
  return <div className="ws-card"><div className="ws-body cal-settings">
    <Section title={`${upper(words.few)} w telefonie`} description={`Kalendarz iPhone’a, Google albo Outlook sam pobierze Twoje ${words.few}. Zmiany widać w nim z opóźnieniem, zwykle do kilku godzin.`}>
      <div className="cal-send"><a className="primary-button" href={webcal}><AppIcon name="mobile" size={16} /><span>Dodaj na tym urządzeniu</span></a><CopyButton text={config.feedUrl} label="Kopiuj link" /><button type="button" className="secondary-button" aria-expanded={code} onClick={() => setCode(!code)}><AppIcon name="scan-barcode" size={16} /><span>{code ? "Ukryj kod" : "Kod dla iPhone’a"}</span></button></div>
      {code && <div className="cal-code"><QrCode text={webcal} label="Kod QR z adresem Twojego kalendarza" /><p>Zeskanuj aparatem iPhone’a i wybierz Subskrybuj. Tego kodu nie pokazuj klientom: prowadzi do Twoich {words.many}.</p></div>}
      <ol className="cal-steps"><li><strong>iPhone:</strong> kliknij „Dodaj na tym urządzeniu” i wybierz Subskrybuj.</li><li><strong>Google:</strong> na komputerze otwórz calendar.google.com, przy „Inne kalendarze” kliknij plus, wybierz „Z adresu URL” i wklej link.</li><li><strong>Outlook:</strong> Dodaj kalendarz, Subskrybuj z internetu, wklej link.</li></ol>
      <p className="ui-hint">Kto ma ten link, widzi Twoje {words.few}. Nie publikuj go.</p>
      {canManage && (renewing ? <div className="cal-clash"><p>Stary link przestanie działać i trzeba będzie dodać kalendarz od nowa.</p><div><button type="button" className="danger-button" onClick={async () => { if (await save({ action: "new-feed" })) setRenewing(false); }}>Utwórz nowy link</button><button type="button" className="secondary-button" onClick={() => setRenewing(false)}>Wróć</button></div></div> : <button type="button" className="text-button" onClick={() => setRenewing(true)}>Link trafił w złe ręce? Utwórz nowy</button>)}
    </Section>
    {config.googleConnected ? <Section title="Kalendarz Google" description="Zajęte godziny z Google blokują wolne terminy w rezerwacjach online."><CalendarWorkspace canManage={canManage} organizationId={organizationId} /></Section>
      : <Section title="Kalendarz Google" description="Połącz go, jeśli zapisujesz tam prywatne sprawy. Te godziny przestaną być proponowane klientom."><Link className="secondary-button" href="/integrations">Połącz w Integracjach</Link></Section>}
  </div></div>;
}
