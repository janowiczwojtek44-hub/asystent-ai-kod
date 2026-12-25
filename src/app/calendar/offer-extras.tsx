"use client";

import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from "react";
import AppIcon from "@/app/app-icon";
import { preparePhoto, type DraftPhoto } from "@/app/calendar/photo-files";
import { photoHref } from "@/lib/booking/photos.mjs";
import { MAX_FEATURES, splitFeatures } from "@/lib/booking/showcase.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";

export const ROOM_FEATURES = ["Wi-Fi", "Parking", "Prywatna łazienka", "Wspólna łazienka", "Kuchnia", "Wspólna kuchnia", "Taras", "Balkon", "Kominek", "Klimatyzacja", "Telewizor", "Śniadanie w cenie", "Pościel i ręczniki", "Grill", "Zwierzęta mile widziane", "Łóżeczko dla dziecka"];
export const SERVICE_FEATURES = ["Materiały w cenie", "Konsultacja w cenie", "Dojazd w cenie", "Płatność kartą", "Faktura VAT", "Dla dzieci", "Dla początkujących"];

function Thumb({ photo, alt }: { photo: DraftPhoto; alt: string }) {
  const [url, setUrl] = useState(photo.files ? "" : photoHref(photo.id, true));
  useEffect(() => {
    if (!photo.files) { setUrl(photoHref(photo.id, true)); return; }
    const local = URL.createObjectURL(photo.files.small);
    setUrl(local);
    return () => URL.revokeObjectURL(local);
  }, [photo.files, photo.id]);
  // eslint-disable-next-line @next/next/no-img-element -- podgląd pliku z tego urządzenia albo mała miniatura
  return url ? <img src={url} alt={alt} draggable={false} /> : null;
}

/**
 * Zdjęcia pozycji w ofercie. Dodają się do szkicu, a wysyłają razem z „Zapisz”. Pierwsze jest główne.
 * `rooms`: takie same pokoje; pod zdjęciem można wtedy wybrać, który z nich na nim jest. `onBusy`: czekamy, aż zdjęcie będzie gotowe.
 */
export function PhotoField({ label, hint, photos, max, rooms = [], onBusy, onChange }: { label: string; hint: string; photos: DraftPhoto[]; max: number; rooms?: Array<{ key: string; label: string }>; onBusy: (busy: boolean) => void; onChange: (photos: DraftPhoto[]) => void }) {
  const input = useRef<HTMLInputElement>(null), latest = useRef(photos), [busy, setBusy] = useState(""), [problem, setProblem] = useState(""), [dragged, setDragged] = useState<number | null>(null), [over, setOver] = useState(false);
  latest.current = photos;
  const put = (next: DraftPhoto[]) => { latest.current = next; onChange(next); };

  async function add(files: File[]) {
    const free = max - latest.current.length, chosen = files.slice(0, free), broken: string[] = [];
    setProblem(""); onBusy(true);
    for (const [index, file] of chosen.entries()) {
      setBusy(chosen.length > 1 ? `Przygotowuję ${index + 1} z ${chosen.length}…` : "Przygotowuję…");
      try { const photo = await preparePhoto(file); put([...latest.current, photo]); } catch { broken.push(file.name); }
    }
    setBusy(""); onBusy(false);
    setProblem([
      broken.length ? `Nie udało się otworzyć: ${broken.join(", ")}. Wybierz JPG, PNG albo WebP.` : "",
      files.length > free ? `${free > 0 ? `Dodane tylko pierwsze ${free}` : "Nie ma już miejsca"}: limit to ${max} ${pluralPl(max, ["zdjęcie", "zdjęcia", "zdjęć"])}.` : "",
    ].filter(Boolean).join(" "));
  }
  const pick = (event: ChangeEvent<HTMLInputElement>) => { const files = [...event.target.files || []]; event.target.value = ""; if (files.length) void add(files); };
  const move = (from: number, to: number) => { if (from === to || to < 0 || to >= photos.length) return; const next = [...photos]; next.splice(to, 0, ...next.splice(from, 1)); put(next); };
  // Upuszczone na zdjęcie: plik z pulpitu trafia na koniec, przeciągane zdjęcie zajmuje to miejsce.
  const drop = (event: DragEvent, index: number | null) => {
    const files = [...event.dataTransfer.files].filter(file => file.type.startsWith("image/"));
    event.preventDefault(); event.stopPropagation(); setOver(false); setDragged(null);
    if (files.length) { if (!busy) void add(files); } else if (dragged !== null && index !== null) move(dragged, index);
  };

  return <div className="ui-field">
    <span className="ui-label">{label}</span>
    <div className={`cal-photos ${max === 1 ? "is-single" : ""} ${rooms.length ? "is-signed" : ""} ${over ? "is-over" : ""}`} role="group" aria-label={label} onDragOver={event => { event.preventDefault(); if (dragged === null) setOver(true); }} onDragLeave={() => setOver(false)} onDrop={event => drop(event, null)}>
      {photos.map((photo, index) => <figure key={photo.id} draggable={photos.length > 1} className={dragged === index ? "is-dragged" : ""} onDragStart={event => { event.dataTransfer.effectAllowed = "move"; setDragged(index); }} onDragEnd={() => setDragged(null)} onDrop={event => drop(event, index)}>
        <Thumb photo={photo} alt={`Zdjęcie ${index + 1}`} />
        {!index && photos.length > 1 && <figcaption>Główne</figcaption>}
        <button type="button" className="cal-photo-remove" aria-label={`Usuń zdjęcie ${index + 1}`} title="Usuń" onClick={() => { put(photos.filter(other => other.id !== photo.id)); setProblem(""); }}><AppIcon name="trash" size={14} /></button>
        {photos.length > 1 && <span><button type="button" disabled={!index} aria-label={`Zdjęcie ${index + 1}: wcześniej`} title="Wcześniej" onClick={() => move(index, index - 1)}><AppIcon name="arrow-left-01" size={14} /></button><button type="button" disabled={index === photos.length - 1} aria-label={`Zdjęcie ${index + 1}: później`} title="Później" onClick={() => move(index, index + 1)}><AppIcon name="arrow-right-01" size={14} /></button></span>}
        {rooms.length > 0 && <select aria-label={`Który pokój jest na zdjęciu ${index + 1}`} value={rooms.some(room => room.key === photo.room_id) ? photo.room_id! : ""} onChange={event => put(photos.map(other => other.id === photo.id ? { ...other, room_id: event.target.value || null } : other))}><option value="">Wszystkie</option>{rooms.map(room => <option key={room.key} value={room.key}>{room.label}</option>)}</select>}
      </figure>)}
      {photos.length < max && <button type="button" className="cal-photo-add" disabled={Boolean(busy)} onClick={() => input.current?.click()}>{busy ? <span className="ui-spinner" aria-hidden="true" /> : <AppIcon name="add" size={18} />}<span role="status">{busy || (photos.length ? "Dodaj kolejne" : max === 1 ? "Dodaj zdjęcie" : "Dodaj zdjęcia")}</span></button>}
    </div>
    {problem ? <p className="ui-error" role="alert">{problem}</p> : <p className="ui-hint">{hint}{rooms.length > 0 && photos.length > 0 ? " Pod zdjęciem wybierz, który pokój na nim jest, a goście zobaczą jego numer." : ""}</p>}
    <input ref={input} type="file" accept="image/*" multiple={max > 1} hidden aria-label={label} onChange={pick} />
  </div>;
}

const FEATURE_LENGTH = 40;
const same = (left: string, right: string) => left.toLowerCase() === right.toLowerCase();
/**
 * Krótkie hasła przy ofercie: gotowe do odhaczenia albo własne. `remembered`: własne hasła z innych pokoi lub usług tej firmy.
 * Kilka haseł można wpisać naraz, po przecinku. Odznaczone hasło zostaje na liście, żeby dało się do niego wrócić.
 */
export function FeatureField({ label, hint, placeholder, suggestions, remembered, value, onChange }: { label: string; hint: string; placeholder: string; suggestions: string[]; remembered: string[]; value: string[]; onChange: (value: string[]) => void }) {
  const [text, setText] = useState(""), [problem, setProblem] = useState(""), [seen, setSeen] = useState(value), full = value.length >= MAX_FEATURES;
  const chips = [...suggestions, ...remembered, ...value, ...seen].filter((item, index, all) => all.findIndex(other => same(other, item)) === index);
  const put = (typed: string, rest = "") => {
    const next = [...value], left: string[] = [];
    let issue = "";
    for (const item of splitFeatures(typed)) {
      const known = chips.find(other => same(other, item)) || item;
      if (next.some(other => same(other, known))) continue;
      if (item.length > FEATURE_LENGTH) { issue = `Skróć do ${FEATURE_LENGTH} znaków: „${item}”. Dłuższe rzeczy opisz w opisie.`; left.push(item); }
      else if (next.length >= MAX_FEATURES) { issue = `Zmieści się najwyżej ${MAX_FEATURES} haseł.`; left.push(item); }
      else next.push(known);
    }
    if (next.length > value.length) { onChange(next); setSeen(current => [...current, ...next]); }
    setProblem(issue); setText([...left, rest].filter(Boolean).join(", "));
  };
  const add = () => put(text);
  // Przecinek kończy hasło od razu, tak jak Enter.
  const type = (typed: string) => { const cut = Math.max(typed.lastIndexOf(","), typed.lastIndexOf(";")); if (cut < 0 || problem) { setText(typed); if (problem) setProblem(""); } else put(typed.slice(0, cut), typed.slice(cut + 1).trimStart()); };
  return <div className="ui-field">
    <span className="ui-label">{label}</span>
    <div className="cal-chips" role="group" aria-label={label}>{chips.map(item => { const on = value.includes(item); return <button key={item} type="button" aria-pressed={on} disabled={full && !on} onClick={() => onChange(on ? value.filter(other => other !== item) : [...value, item])}>{item}</button>; })}</div>
    <div className="cal-feature-add"><input aria-label="Własne hasło" placeholder={placeholder} value={text} disabled={full} onChange={event => type(event.target.value)} onBlur={add} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); add(); } }} /><button type="button" className="secondary-button" disabled={full || !text.trim()} onClick={add}>Dodaj</button></div>
    {problem ? <p className="ui-error" role="alert">{problem}</p> : <p className="ui-hint">{full ? `To już ${MAX_FEATURES} haseł. Odznacz któreś, żeby dodać inne.` : hint}</p>}
  </div>;
}
