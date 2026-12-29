"use client";

import { useEffect, useState } from "react";
import AppIcon from "@/app/app-icon";
import { Segmented } from "@/app/ui/sheet";
import { clientSms, smsHref, whatsappHref, type ClientSmsType } from "@/lib/booking/messages.mjs";
import { withOrigin } from "@/lib/booking/origin.mjs";
import { messageData } from "@/lib/booking/view";
import type { BookingConfig, Visit } from "@/lib/booking/types";

/** Telefon czy komputer: na komputerze link sms: zwykle nic nie robi, więc dajemy kopiowanie. */
export function useTouch() {
  const [touch, setTouch] = useState(false);
  useEffect(() => setTouch(window.matchMedia("(pointer: coarse)").matches), []);
  return touch;
}

export function CopyButton({ text, label = "Kopiuj", done = "Skopiowano", className = "secondary-button", onCopied }: { text: string; label?: string; done?: string; className?: string; onCopied?: () => void }) {
  const [copied, setCopied] = useState(false);
  return <button type="button" className={className} onClick={async () => {
    try { await navigator.clipboard.writeText(text); } catch { return; }
    setCopied(true); onCopied?.(); setTimeout(() => setCopied(false), 2000);
  }}><AppIcon name={copied ? "tick-circle" : "copy"} size={16} /><span aria-live="polite">{copied ? done : label}</span></button>;
}

/** Gotowa wiadomość z telefonu właściciela: SMS, WhatsApp albo skopiowany tekst. Zero kosztów, zero automatów. */
export function SendButtons({ phone, text, onSent, quiet = false }: { phone: string; text: string; onSent?: () => void; quiet?: boolean }) {
  const touch = useTouch(), main = quiet ? "secondary-button" : "primary-button";
  return <div className="cal-send">
    {touch ? <a className={main} href={smsHref(phone, text)} onClick={onSent}><AppIcon name="sms" size={16} /><span>SMS</span></a> : <CopyButton text={text} label="Kopiuj treść" className={main} onCopied={onSent} />}
    <a className="secondary-button" href={whatsappHref(phone, text)} target="_blank" rel="noopener noreferrer" onClick={onSent}><AppIcon name="whatsapp" size={16} /><span>WhatsApp</span></a>
  </div>;
}

const LABELS: Record<ClientSmsType, string> = { remind: "Przypomnienie", confirm: "Potwierdzenie", moved: "Nowy termin", cancelled: "Odwołanie", early: "Wcześniejszy termin", invite: "Zaproszenie", onway: "Jadę", late: "Spóźnię się", deposit: "Prośba o wpłatę", paid: "Wpłata dotarła", arrival: "Przyjazd" };

export default function Composer({ visit, config, now, types, onSent }: { visit: Visit; config: BookingConfig; now: Date; types: ClientSmsType[]; onSent?: (type: ClientSmsType) => void }) {
  const make = (value: ClientSmsType) => clientSms(value, messageData(visit, config), { now, visitUrl: visit.url, bookingUrl: config.settings?.online_enabled ? withOrigin(config.bookingUrl, value === "invite" ? "powrot" : "") : "" });
  const [type, setType] = useState(types[0]), [text, setText] = useState(() => make(types[0]));
  if (!visit.phone) return null;
  return <div className="cal-composer">
    {types.length > 1 && <Segmented label="Rodzaj wiadomości" value={type} options={types.map(value => ({ value, label: LABELS[value] }))} onChange={value => { setType(value); setText(make(value)); }} />}
    <textarea aria-label="Treść wiadomości" rows={4} maxLength={600} value={text} onChange={event => setText(event.target.value)} />
    <SendButtons phone={visit.phone} text={text} onSent={() => onSent?.(type)} />
  </div>;
}
