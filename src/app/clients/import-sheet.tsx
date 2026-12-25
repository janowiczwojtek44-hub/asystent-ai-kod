"use client";

import { useMemo, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import { api, errorText } from "@/app/calendar/api";
import { Sheet } from "@/app/ui/sheet";
import { parseClients } from "@/lib/booking/clients-import.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";

const MAX_FILE = 3 * 1024 * 1024;
/** Pliki z Excela bywają w starym polskim kodowaniu. Gdy UTF-8 się nie zgadza, czytamy je jako Windows-1250. */
async function readText(file: File) {
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1250").decode(bytes); }
}

/** Import: wklejona lista, plik CSV albo kontakty z telefonu. Podgląd przed zapisem, bez wysyłania pliku na serwer. */
export default function ImportSheet({ onClose, onDone }: { onClose: () => void; onDone: (added: number, skipped: number) => void }) {
  const file = useRef<HTMLInputElement>(null), [text, setText] = useState(""), [name, setName] = useState(""), [saving, setSaving] = useState(false), [error, setError] = useState("");
  const result = useMemo(() => text.trim() ? parseClients(text) : null, [text]), rows = result?.rows || [], people = pluralPl(rows.length, ["osobę", "osoby", "osób"]);

  const pick = async (chosen: File | undefined) => {
    if (!chosen) return;
    setError("");
    if (/\.(xlsx|xls|ods|numbers)$/i.test(chosen.name)) { setError("Tego pliku nie odczytamy. W Excelu wybierz „Zapisz jako” i CSV albo zaznacz komórki i wklej je tutaj."); return; }
    if (chosen.size > MAX_FILE) { setError("Ten plik jest za duży. Podziel listę na mniejsze części."); return; }
    try { setText(await readText(chosen)); setName(chosen.name); } catch { setError("Nie udało się odczytać pliku. Wklej listę ręcznie."); }
  };
  const save = async () => {
    setSaving(true); setError("");
    try { const data = await api<{ added: number; skipped: number }>("POST", "/api/clients", { action: "import", rows }); onDone(data.added, data.skipped); } catch (caught) { setError(errorText(caught)); setSaving(false); }
  };

  return <Sheet open title="Wczytaj listę klientów" description="Z Excela, zeszytu albo kontaktów w telefonie." onClose={onClose} dirty={rows.length > 0 && !saving} footer={<><button type="button" className="primary-button" disabled={!rows.length || saving} onClick={() => void save()}>{saving ? "Zapisuję…" : rows.length ? `Dodaj ${rows.length} ${people}` : "Dodaj"}</button><button type="button" className="secondary-button" onClick={onClose}>Anuluj</button></>}>
    <div className="cal-form">
      {error && <p className="form-message error" role="alert">{error}</p>}
      <label className="ui-field"><span className="ui-label">Wklej listę</span><textarea data-autofocus="" rows={7} spellCheck={false} placeholder={"Anna Nowak  600 100 200\nJan Kowalski  601 100 200  jan@example.com"} value={text} onChange={event => { setText(event.target.value); setName(""); }} /><span className="ui-hint">Jedna osoba w wierszu. Możesz wkleić zaznaczone komórki prosto z Excela.</span></label>
      <div className="cli-file"><input ref={file} type="file" hidden accept=".csv,.txt,.vcf,.tsv,text/csv,text/vcard,text/plain" onChange={event => { void pick(event.target.files?.[0]); event.target.value = ""; }} /><button type="button" className="secondary-button" onClick={() => file.current?.click()}><AppIcon name="document-text" size={16} />Wybierz plik CSV lub vCard</button>{name && <span>{name}</span>}</div>
      {result && (rows.length ? <div className="cli-preview">
        <p><strong>Rozpoznaliśmy {rows.length} {people}.</strong>{result.duplicates > 0 && ` Powtórzenia (${result.duplicates}) pominiemy.`}{result.skipped > 0 && ` Wierszy bez nazwiska i telefonu: ${result.skipped}.`}</p>
        <ul>{rows.slice(0, 6).map((row, index) => <li key={index}><strong>{row.name}</strong><span>{[row.phone && formatPhone(row.phone), row.email, row.notes].filter(Boolean).join(", ") || "bez kontaktu"}</span></li>)}</ul>
        {rows.length > 6 && <p className="ui-hint">i {rows.length - 6} dalszych</p>}
      </div> : <p className="ui-hint">Nie widzimy tu żadnej osoby. Sprawdź, czy w wierszu jest nazwisko albo telefon.</p>)}
      <p className="ui-hint">Wczytuj tylko własnych klientów. Osób, które już masz, nie zmienimy.</p>
    </div>
  </Sheet>;
}
