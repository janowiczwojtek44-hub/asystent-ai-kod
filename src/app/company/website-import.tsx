"use client";

import { useState } from "react";
import type { HoursDay, SiteSuggestions } from "@/lib/company/site-import.mjs";
import { errorText } from "@/lib/ui/error-text.mjs";

export type ImportField = keyof SiteSuggestions;
const LABELS: Record<ImportField, string> = {
  business_name: "Nazwa firmy", industry: "Branża", description: "Opis działalności", offerings: "Usługi lub produkty", prices: "Ceny",
  address: "Adres", phone: "Telefon", business_email: "E-mail firmy", social_links: "Profile społecznościowe",
  booking_info: "Rezerwacje", faqs: "Najczęstsze pytania", hours: "Godziny pracy",
};
const ORDER = Object.keys(LABELS) as ImportField[];
const DAYS = ["Pn", "Wt", "Śr", "Cz", "Pt", "So", "Nd"];

export const formatHours = (hours: HoursDay[]) => hours.filter(day => day.is_open).map(day => `${DAYS[day.weekday - 1]} ${day.opens_at}–${day.closes_at}`).join(", ") || "Zamknięte";

type Props = {
  initialUrl: string;
  fields: ImportField[];
  /** Czy pole ma już treść — wtedy podpowiedź nie jest domyślnie zaznaczona. */
  isFilled: (field: ImportField) => boolean;
  onApply: (values: SiteSuggestions, url: string) => void;
};

export default function WebsiteImport({ initialUrl, fields, isFilled, onApply }: Props) {
  const [url, setUrl] = useState(initialUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [done, setDone] = useState("");
  const [result, setResult] = useState<SiteSuggestions | null>(null);
  const [picked, setPicked] = useState<Set<ImportField>>(new Set());

  async function load() {
    setBusy(true); setError(""); setNote(""); setDone(""); setResult(null);
    try {
      const response = await fetch("/api/company/website-import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Nie udało się odczytać strony.");
      const suggestions = Object.fromEntries(Object.entries(data.suggestions || {}).filter(([key]) => fields.includes(key as ImportField))) as SiteSuggestions;
      setNote(data.note || "");
      if (!Object.keys(suggestions).length) { setError(data.note ? "" : "Na stronie nie znaleźliśmy danych do profilu. Uzupełnij go ręcznie."); return; }
      setResult(suggestions);
      setPicked(new Set((Object.keys(suggestions) as ImportField[]).filter(field => !isFilled(field))));
    } catch (cause) { setError(errorText(cause, "Nie udało się odczytać strony.")); }
    finally { setBusy(false); }
  }

  function apply() {
    if (!result) return;
    const values = Object.fromEntries(Object.entries(result).filter(([key]) => picked.has(key as ImportField))) as SiteSuggestions;
    onApply(values, /^https?:\/\//i.test(url) ? url : `https://${url}`);
    setDone(`Wstawiono ${picked.size} ${picked.size === 1 ? "pole" : picked.size < 5 ? "pola" : "pól"}. Sprawdź je i zapisz.`);
    setResult(null);
  }

  const toggle = (field: ImportField) => setPicked(current => { const next = new Set(current); if (next.has(field)) next.delete(field); else next.add(field); return next; });

  return <div className="site-import">
    <div className="site-import-row">
      <label>Masz stronę internetową?<input type="text" inputMode="url" maxLength={500} value={url} onChange={event => setUrl(event.target.value)} placeholder="twoja-firma.pl"
        onKeyDown={event => { if (event.key !== "Enter") return; event.preventDefault(); if (!busy && url.trim().length >= 4) void load(); }} /></label>
      <button type="button" className="secondary-button" onClick={load} disabled={busy || url.trim().length < 4}>{busy ? "Czytam stronę…" : "Uzupełnij ze strony"}</button>
    </div>
    {!result && !error && !note && !done && <small className="field-hint">Przeczytamy stronę i zaproponujemy dane do profilu. Nic nie zapisze się bez Twojej zgody.</small>}
    {busy && <small className="field-hint">To może potrwać do pół minuty.</small>}
    {error && <div className="form-message error" role="alert">{error}</div>}
    {note && <div className="form-message" role="status">{note}</div>}
    {done && <div className="form-message success" role="status">{done}</div>}
    {result && <div className="site-import-results">
      <strong>Znalezione na stronie</strong>
      <ul>{ORDER.filter(field => result[field] !== undefined).map(field => {
        const value = result[field];
        return <li key={field}><label className="site-import-item">
          <input type="checkbox" checked={picked.has(field)} onChange={() => toggle(field)} />
          <span><b>{LABELS[field]}</b>{isFilled(field) && <em> — zastąpi obecną treść</em>}<span className="site-import-value">{Array.isArray(value) ? formatHours(value) : value}</span></span>
        </label></li>;
      })}</ul>
      <div className="site-import-actions">
        <button type="button" className="primary-button" onClick={apply} disabled={!picked.size}>Wstaw zaznaczone</button>
        <button type="button" className="text-button" onClick={() => setResult(null)}>Anuluj</button>
      </div>
    </div>}
  </div>;
}

/** Wersja dla Profilu firmy: formularz jest renderowany na serwerze, więc czytamy i wpisujemy pola po nazwach. */
export function CompanyWebsiteImport({ formId, initialUrl }: { formId: string; initialUrl: string }) {
  const form = () => document.getElementById(formId) as HTMLFormElement | null;
  const field = (name: string) => form()?.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
  return <WebsiteImport initialUrl={initialUrl} fields={ORDER}
    isFilled={name => name === "hours" ? [1, 2, 3, 4, 5, 6, 7].some(day => (field(`open_${day}`) as HTMLInputElement | null)?.checked) : Boolean(field(name)?.value.trim())}
    onApply={(values, url) => {
      for (const [name, value] of Object.entries(values)) {
        if (name === "hours" && Array.isArray(value)) {
          for (const day of value) {
            const open = field(`open_${day.weekday}`) as HTMLInputElement | null; if (open) open.checked = day.is_open;
            const opens = field(`opens_at_${day.weekday}`); if (opens) opens.value = day.opens_at;
            const closes = field(`closes_at_${day.weekday}`); if (closes) closes.value = day.closes_at;
          }
        } else if (typeof value === "string") { const input = field(name); if (input) input.value = value; }
      }
      const website = field("website_url"); if (website && !website.value.trim()) website.value = url;
    }} />;
}
