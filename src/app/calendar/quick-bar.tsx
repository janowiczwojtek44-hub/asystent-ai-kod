"use client";

import { useMemo, useState } from "react";
import AppIcon from "@/app/app-icon";
import { api, ApiError, errorText } from "@/app/calendar/api";
import { draftFromEntry, draftPayload, type Draft } from "@/app/calendar/draft";
import type { SaveResult } from "@/app/calendar/visit-form";
import { parseQuickEntry } from "@/lib/booking/quick-entry.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { money } from "@/lib/booking/messages.mjs";
import { chosenCard, chosenItem, roomTag } from "@/lib/booking/rooms.mjs";
import { ownerName } from "@/lib/booking/view";
import { durationLabel, formatDay, minutesLabel, relativeDay } from "@/lib/booking/time.mjs";
import type { BookingConfig } from "@/lib/booking/types";
import type { Trade } from "@/lib/trades/presets.mjs";

/** Jedno zdanie zamiast formularza: „Anna jutro 14 koloryzacja 600 100 200”. Rozpoznane rzeczy widać od razu. */
export default function QuickBar({ config, trade, today, onSaved, onForm, onError }: { config: BookingConfig; trade: Trade; today: string; onSaved: (result: SaveResult) => void; onForm: (draft: Draft) => void; onError: (message: string) => void }) {
  const [text, setText] = useState(""), [saving, setSaving] = useState(false), stays = config.settings?.mode === "stays";
  const services = useMemo(() => config.services.filter(item => item.is_active), [config.services]), people = useMemo(() => config.resources.filter(item => item.is_active), [config.resources]), entry = useMemo(() => text.trim() ? parseQuickEntry(text, { today, services, resources: people }) : null, [text, today, services, people]);
  const service = entry && services.find(item => item.id === entry.serviceId), resource = entry && chosenItem(people, entry.resourceId), block = entry?.kind === "block";
  // Pobyt zapisujemy od razu dopiero, gdy znamy też pokój. Bez niego formularz pozwala go wybrać.
  const ready = Boolean(entry && (block ? entry.day : stays ? entry.day && entry.endDay && entry.name && resource : entry.day && entry.minutes !== null && entry.name));
  const first = people.find(item => item.kind === "room"), example = stays ? `np. Kowalscy 3-5.07 ${roomTag(first?.room_number) || first?.name || "Domek 1"}${config.settings?.ask_arrival ? " o 18" : ""} 600 100 200` : `np. Anna jutro 14 ${(services[0]?.name || trade.services[0]?.name || "wizyta").toLowerCase()} 600 100 200`;

  const submit = async () => {
    if (!entry || saving) return;
    const draft = draftFromEntry(entry, config, today);
    if (!ready) { onForm(draft); setText(""); return; }
    setSaving(true);
    try {
      const result = await api<Omit<SaveResult, "edited">>("POST", "/api/visits", { ...draftPayload(draft), notify: Boolean(draft.email && config.settings?.confirm_email && config.mailboxes.length), repeat: null, onConflict: "ask" });
      setText(""); onSaved({ ...result, edited: false });
    } catch (caught) {
      // Zajęty termin albo zły numer: otwieramy formularz z tym, co już wiemy.
      onError(errorText(caught));
      if (caught instanceof ApiError && caught.status && caught.status < 500) { onForm(draft); setText(""); }
    } finally { setSaving(false); }
  };

  const chips: Array<{ key: string; label: string; missing?: boolean }> = !entry ? [] : [
    entry.day ? { key: "day", label: `${["dziś", "jutro", "pojutrze"].includes(relativeDay(entry.day, today)) ? `${relativeDay(entry.day, today)}, ` : ""}${formatDay(entry.day, "short")}${entry.endDay ? ` – ${formatDay(entry.endDay, "short")}` : ""}` } : { key: "day", label: "dzień?", missing: true },
    ...(entry.minutes !== null ? [{ key: "time", label: `${stays && !block ? "przyjazd " : ""}${minutesLabel(entry.minutes)}` }] : stays || block ? [] : [{ key: "time", label: "godzina?", missing: true }]),
    ...(block ? [{ key: "block", label: entry.title || "Wolne" }] : entry.name ? [{ key: "name", label: entry.name }] : [{ key: "name", label: "kto?", missing: true }]),
    ...(service ? [{ key: "service", label: `${service.name}, ${durationLabel(entry.durationMin || service.duration_min)}` }] : entry.durationMin ? [{ key: "duration", label: durationLabel(entry.durationMin) }] : []),
    ...(resource ? [{ key: "resource", label: chosenCard(entry!.resourceId) ? `${resource.name}, pierwszy wolny` : ownerName(resource) }] : []), ...(entry.people ? [{ key: "people", label: `${entry.people} os.` }] : []),
    ...(entry.phone ? [{ key: "phone", label: formatPhone(entry.phone) }] : []), ...(entry.email ? [{ key: "email", label: entry.email }] : []), ...(entry.priceGr !== null ? [{ key: "price", label: money(entry.priceGr) }] : []),
  ];
  return <form className="cal-quick" onSubmit={event => { event.preventDefault(); void submit(); }}>
    <div className="cal-quick-field">
      <AppIcon name="flash" size={18} />
      <input aria-label="Szybki wpis do kalendarza" placeholder={example} value={text} maxLength={300} autoComplete="off" enterKeyHint={ready ? "done" : "next"} onChange={event => setText(event.target.value)} onKeyDown={event => { if (event.key === "Escape") setText(""); }} />
      {entry && <button type="submit" className={ready ? "primary-button" : "secondary-button"} disabled={saving}>{saving ? "Zapisuję…" : ready ? "Zapisz" : "Dalej"}</button>}
    </div>
    {chips.length > 0 && <p className="cal-quick-chips" aria-live="polite">{chips.map(chip => <span key={chip.key} className={chip.missing ? "is-missing" : ""}>{chip.label}</span>)}</p>}
  </form>;
}
