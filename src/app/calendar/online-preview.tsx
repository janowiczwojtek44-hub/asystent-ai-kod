"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import AppIcon from "@/app/app-icon";
import { Sheet } from "@/app/ui/sheet";
import { publicPage } from "@/lib/booking/public-page";
import type { BookingConfig } from "@/lib/booking/types";

const BookingPage = dynamic(() => import("@/app/booking/booking-page"), { ssr: false, loading: () => <div className="book-wait" role="status"><span className="ui-spinner" aria-hidden="true" /> Wczytuję podgląd…</div> });

/** Podgląd strony rezerwacji na żywo: ta sama strona co u klienta, z prawdziwymi terminami, tylko bez zapisu. */
export default function OnlinePreview({ config, nowIso }: { config: BookingConfig; nowIso: string }) {
  const [open, setOpen] = useState(false), settings = config.settings!, page = publicPage(config);
  // Zmiana zasad dostępności albo zaliczki wczytuje terminy od nowa; zmiana samych tekstów nie przerywa oglądania.
  const rules = [settings.mode, settings.lead_time_min, settings.horizon_days, settings.min_nights, settings.choose_resource, settings.auto_confirm, settings.deposit_mode, settings.deposit_percent, settings.deposit_fixed_gr, settings.deposit_kind, settings.deposit_days, settings.ask_arrival, settings.arrival_until].join("|");
  const view = <BookingPage key={rules} page={page} nowIso={nowIso} preview />;
  return <aside className="ws-side cal-preview is-page">
    <div className="cal-preview-side"><p><AppIcon name="eye" size={16} />Tak widzi to klient. Kliknij i sprawdź.</p><div className="cal-preview-frame">{view}</div></div>
    <button type="button" className="secondary-button cal-preview-open" onClick={() => setOpen(true)}><AppIcon name="eye" size={16} /><span>Podgląd strony</span></button>
    <Sheet open={open} title="Podgląd strony" description="Tak widzi to klient. Nic się nie zapisze." onClose={() => setOpen(false)}><div className="cal-preview-sheet">{open && view}</div></Sheet>
  </aside>;
}
