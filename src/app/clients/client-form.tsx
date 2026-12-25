"use client";

import { useState } from "react";
import { api, ApiError, errorText } from "@/app/calendar/api";
import { Sheet } from "@/app/ui/sheet";
import { formatPhone } from "@/lib/booking/phone.mjs";
import type { BookingConfig, ClientRow } from "@/lib/booking/types";

type Known = { id: string; name: string };
/** Dane klienta w kształcie, którego oczekuje API. Zapis zawsze wysyła całą kartę. */
export const clientBody = (client: ClientRow, patch: Record<string, unknown> = {}) => ({ name: client.name, phone: client.phone, email: client.email, address: client.address, notes: client.notes, details: client.details, remindersOff: client.reminders_off, ...patch });

/** Nowy klient albo zmiana danych. */
export default function ClientForm({ client = null, config, onClose, onSaved, onOpen }: { client?: ClientRow | null; config: BookingConfig; onClose: () => void; onSaved: (id: string, name: string, row: ClientRow | null) => void; onOpen?: (id: string) => void }) {
  const start = { name: client?.name || "", phone: client?.phone ? formatPhone(client.phone) : "", email: client?.email || "", address: client?.address || "", notes: client?.notes || "", details: client?.details || {} as Record<string, string> };
  const [form, setForm] = useState(start), [saving, setSaving] = useState(false), [error, setError] = useState(""), [known, setKnown] = useState<Known | null>(null), fields = config.settings?.client_fields || [];
  const set = (patch: Partial<typeof start>) => { setForm(current => ({ ...current, ...patch })); setKnown(null); setError(""); };

  const save = async (allowDuplicate = false) => {
    if (!form.name.trim()) { setError("Podaj imię i nazwisko albo nazwę firmy."); return; }
    setSaving(true); setError("");
    try {
      if (client) {
        const data = await api<{ client: ClientRow }>("PATCH", `/api/clients/${client.id}`, clientBody(client, form));
        onSaved(data.client.id, data.client.name, data.client);
      } else {
        const data = await api<{ id: string }>("POST", "/api/clients", { action: "create", client: form, allowDuplicate });
        onSaved(data.id, form.name.trim(), null);
      }
    } catch (caught) {
      setError(errorText(caught));
      const data = caught instanceof ApiError ? caught.data as { known?: Known } : null;
      if (data?.known) setKnown(data.known);
    } finally { setSaving(false); }
  };

  return <Sheet open title={client ? "Dane klienta" : "Nowy klient"} onClose={onClose} dirty={JSON.stringify(form) !== JSON.stringify(start)} footer={known
    ? <div className="cal-clash"><p>{error}</p><div>{onOpen && <button type="button" className="primary-button" onClick={() => onOpen(known.id)}>Otwórz tę kartę</button>}<button type="button" className="secondary-button" disabled={saving} onClick={() => void save(true)}>Dodaj mimo to</button></div></div>
    : <><button type="submit" form="client-form" className="primary-button" disabled={saving}>{saving ? "Zapisuję…" : "Zapisz"}</button><button type="button" className="secondary-button" onClick={onClose}>Anuluj</button></>}>
    <form id="client-form" className="cal-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      {error && !known && <p className="form-message error" role="alert">{error}</p>}
      <label className="ui-field"><span className="ui-label">Imię i nazwisko albo firma</span><input data-autofocus="" autoComplete="off" maxLength={120} value={form.name} onChange={event => set({ name: event.target.value })} /></label>
      <div className="cal-two">
        <label className="ui-field"><span className="ui-label">Telefon</span><input type="tel" inputMode="tel" autoComplete="off" maxLength={40} placeholder="600 100 200" value={form.phone} onChange={event => set({ phone: event.target.value })} /></label>
        <label className="ui-field"><span className="ui-label">E-mail</span><input type="email" inputMode="email" autoComplete="off" maxLength={320} value={form.email} onChange={event => set({ email: event.target.value })} /></label>
      </div>
      <label className="ui-field"><span className="ui-label">Adres</span><input autoComplete="off" maxLength={300} placeholder="Jeśli dojeżdżasz do klienta" value={form.address} onChange={event => set({ address: event.target.value })} /></label>
      {fields.map(field => <label key={field.key} className="ui-field"><span className="ui-label">{field.label}</span><input autoComplete="off" maxLength={300} placeholder={field.placeholder} value={form.details[field.key] || ""} onChange={event => set({ details: { ...form.details, [field.key]: event.target.value } })} /></label>)}
      <label className="ui-field"><span className="ui-label">Notatki</span><textarea rows={4} maxLength={2000} value={form.notes} onChange={event => set({ notes: event.target.value })} /><span className="ui-hint">Widzi je tylko Twoja firma. Nie wpisuj danych o zdrowiu.</span></label>
    </form>
  </Sheet>;
}
