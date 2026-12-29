"use client";

import { useEffect, useId, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import { api } from "@/app/calendar/api";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { dayKey, formatDay } from "@/lib/booking/time.mjs";
import type { ClientOverview, ClientRow, Visit } from "@/lib/booking/types";
import type { ClientField } from "@/lib/trades/presets.mjs";

type Card = { client: ClientRow; visits: Visit[] };
type Value = { clientId: string | null; clientName: string; name: string; phone: string; email: string };

/** Klient do wizyty: wpisujesz imię albo telefon, a kartoteka podpowiada. Nowy zapisuje się sam. */
export function ClientPicker({ value, fields, onChange, onCard, suggest = true }: { value: Value; fields: ClientField[]; onChange: (value: Value) => void; onCard?: (card: Card) => void; suggest?: boolean }) {
  const id = useId(), [found, setFound] = useState<ClientOverview[]>([]), [open, setOpen] = useState(false), [active, setActive] = useState(0), [card, setCard] = useState<Card | null>(null), query = useRef(""), told = useRef(onCard);
  const search = (text: string) => { query.current = text.trim(); setOpen(true); setActive(0); };

  useEffect(() => {
    const text = query.current;
    if (!suggest || value.clientId || text.replace(/\D/g, "").length < 4 && text.length < 2) { setFound([]); return; }
    let current = true;
    const timer = setTimeout(() => { api<{ clients: ClientOverview[] }>("POST", "/api/clients", { action: "search", q: text }).then(data => { if (current) setFound(data.clients.slice(0, 5)); }).catch(() => undefined); }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [value.name, value.phone, value.clientId, suggest]);

  // Kartę pobieramy tylko po zmianie osoby, ale oddajemy ją formularzowi w jego obecnym stanie.
  useEffect(() => { told.current = onCard; }, [onCard]);
  useEffect(() => {
    if (!value.clientId) { setCard(null); return; }
    let current = true;
    api<Card>("GET", `/api/clients/${value.clientId}`).then(data => { if (current) { setCard(data); told.current?.(data); } }).catch(() => undefined);
    return () => { current = false; };
  }, [value.clientId]);

  const pick = (client: ClientOverview) => { setFound([]); setOpen(false); onChange({ ...value, clientId: client.id, clientName: client.name, name: "", phone: "", email: "" }); };

  if (value.clientId) {
    const last = card?.visits.find(visit => visit.status === "done" || Date.parse(visit.startsAt) < Date.now()), known = fields.filter(field => card?.client.details[field.key]);
    return <div className="cal-client">
      <span className="cal-client-mark">{(value.clientName || "?").slice(0, 1).toUpperCase()}</span>
      <div><strong>{value.clientName}</strong>
        <p>{[card?.client.phone && formatPhone(card.client.phone), card?.client.email].filter(Boolean).join(", ") || (card ? "Bez telefonu i e-maila" : "Wczytuję…")}</p>
        {last && <p>Ostatnio {formatDay(dayKey(last.startsAt), "date")}{last.title && `, ${last.title}`}</p>}
        {known.length > 0 && <p>{known.map(field => `${field.label}: ${card!.client.details[field.key]}`).join(". ")}</p>}
        {card?.client.notes && <p className="cal-client-note">{card.client.notes}</p>}
      </div>
      <button type="button" className="text-button" onClick={() => onChange({ clientId: null, clientName: "", name: "", phone: "", email: "" })}>Zmień</button>
    </div>;
  }
  const list = open && found.length > 0;
  return <div className="cal-client-new">
    <div className="ui-field cal-suggest">
      <label className="ui-label" htmlFor={id}>Klient</label>
      <input id={id} data-autofocus="" autoComplete="off" maxLength={120} placeholder="Imię i nazwisko" value={value.name} role="combobox" aria-expanded={list} aria-controls={`${id}-list`} aria-autocomplete="list"
        onChange={event => { search(event.target.value); onChange({ ...value, name: event.target.value }); }} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={event => { if (!list) return; if (event.key === "ArrowDown") { event.preventDefault(); setActive(index => Math.min(found.length - 1, index + 1)); } if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => Math.max(0, index - 1)); } if (event.key === "Enter") { event.preventDefault(); pick(found[active]); } if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setOpen(false); } }} />
      {list && <ul id={`${id}-list`} role="listbox" className="cal-suggest-list">{found.map((client, index) => <li key={client.id} role="option" aria-selected={index === active} className={index === active ? "is-active" : ""} onMouseEnter={() => setActive(index)} onMouseDown={event => { event.preventDefault(); pick(client); }}>
        <strong>{client.name}</strong><span>{[client.phone && formatPhone(client.phone), client.last_at && `ostatnio ${formatDay(dayKey(client.last_at), "date")}`].filter(Boolean).join(", ") || client.email || "w kartotece"}</span></li>)}</ul>}
    </div>
    <div className="cal-two">
      <label className="ui-field"><span className="ui-label">Telefon</span><input type="tel" inputMode="tel" autoComplete="off" maxLength={40} placeholder="600 100 200" value={value.phone} onChange={event => { search(event.target.value); onChange({ ...value, phone: event.target.value }); }} /></label>
      <label className="ui-field"><span className="ui-label">E-mail</span><input type="email" inputMode="email" autoComplete="off" maxLength={320} placeholder="do przypomnień" value={value.email} onChange={event => onChange({ ...value, email: event.target.value })} /></label>
    </div>
    {!list && open && found.length === 0 && value.phone.replace(/\D/g, "").length >= 9 && value.name.trim().length > 1 && <p className="ui-hint"><AppIcon name="profile-add" size={14} /> Nowa osoba. Zapiszemy ją w kartotece.</p>}
  </div>;
}
