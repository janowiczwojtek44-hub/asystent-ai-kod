"use client";

import AppIcon from "@/app/app-icon";
import { Switch } from "@/app/ui";
import { nextNumber, numberInName, numbersText, roomCards } from "@/lib/booking/rooms.mjs";
import type { BookingResource } from "@/lib/booking/types";

/** Jeden prawdziwy pokój na karcie. Bez id: nowy. `main`: pokój, od którego zaczęła się karta. */
export type Unit = { key: string; id?: string; number: string; /** Czym się różni: „widok na staw”. */ note: string; main?: boolean; guess?: boolean };
export const unitsOf = (resources: BookingResource[], id: string | null): Unit[] | null => {
  const card = roomCards(resources).find(item => item.id === id);
  return !card || !card.rooms.some(room => room.room_number) ? null : card.rooms.map(room => ({ key: room.id, id: room.id, number: room.room_number, note: room.room_note, main: room.id === id }));
};
/** Pokoje z listy, które są osobnymi kartami, więc można je dołączyć. */
const singles = (resources: BookingResource[], self: string | null) => roomCards(resources).filter(card => card.kind === "room" && card.id !== self && card.rooms.length === 1);
/**
 * Od czego zacząć: numer z nazwy („Pokój 4”), a obok pokoje z listy, które różnią się tylko numerem („Pokój 5” w tej samej cenie).
 * Gdy takich nie ma, podpowiadamy następny numer (`guess`); zniknie, gdy właściciel dołączy prawdziwy pokój.
 */
export const firstUnits = (name: string, id: string | null, resources: BookingResource[]): Unit[] => {
  const self = resources.find(room => room.id === id), number = numberInName(name) || "1", main: Unit = { key: id || "main", ...(id ? { id } : {}), number, note: self?.room_note || "", main: true };
  const alike = !self || !numberInName(name) ? [] : singles(resources, id).filter(room => numberInName(room.name) && plainName(room.name) === plainName(name) && room.capacity === self.capacity && room.price_gr === self.price_gr);
  return [main, ...(alike.length ? alike.map(room => ({ key: room.id, id: room.id, number: numberInName(room.name), note: room.room_note })) : [{ key: crypto.randomUUID(), number: nextNumber([number]), note: "", guess: true }])];
};
/** Nazwa dla gości nie potrzebuje numeru: „Pokój dwuosobowy nr 4” -> „Pokój dwuosobowy”. */
export const plainName = (name: string) => !numberInName(name) ? name : name.replace(/[\s,]*(?:nr\.?\s*)?\d{1,4}[a-zA-Z]?\s*$/, "").trim() || name;
export function unitsError(units: Unit[] | null) {
  if (!units) return "";
  const numbers = units.map(unit => unit.number.trim().toLowerCase());
  return numbers.some(number => !number) ? "Wpisz numer każdego pokoju." : new Set(numbers).size < numbers.length ? "Dwa pokoje mają ten sam numer. Popraw jeden z nich." : "";
}
const plain = (units: Unit[] | null) => JSON.stringify((units || []).map(unit => [unit.id, unit.number.trim(), unit.note.trim()]));
export const sameUnits = (left: Unit[] | null, right: Unit[] | null) => plain(left) === plain(right);

/** „Mam kilka takich samych pokoi”: gość widzi jedną kartę, a pod spodem są prawdziwe numery. */
export default function RoomUnits({ units, saved, resources, self, name, error, signed, pick, onPick, onToggle, onChange }: {
  /** Czy któreś zdjęcie ma podpisany pokój. */ signed: boolean; /** Czy gość może wybrać konkretny pokój. */ pick: boolean; onPick: (pick: boolean) => void;
  units: Unit[] | null; saved: Unit[] | null; resources: BookingResource[]; self: string | null; name: string; error: string; onToggle: (on: boolean) => void; onChange: (units: Unit[]) => void;
}) {
  const used = new Set(units?.map(unit => unit.id)), alone = singles(resources, self), others = alone.filter(card => !used.has(card.id)), joined = alone.filter(card => used.has(card.id));
  const join = (room: BookingResource) => { const kept = units!.filter(unit => !unit.guess); onChange([...kept, { key: room.id, id: room.id, number: room.room_number || numberInName(room.name) || nextNumber(kept.map(unit => unit.number)), note: room.room_note }]); };
  const split = !units && saved && saved.length > 1, many = (units?.length || 0) > 1, shown = many && (signed || units!.some(unit => unit.note.trim()));
  const edit = (key: string, values: Partial<Unit>) => onChange(units!.map(unit => unit.key === key ? { ...unit, ...values, guess: false } : unit));
  return <div className="cal-units">
    <Switch label="Mam kilka takich samych pokoi" description={shown ? "Goście widzą jeden pokój, a w nim numery i to, czym się różnią." : units ? "Goście widzą jeden pokój. Numer, który dostanie gość, zobaczysz tylko Ty, w kalendarzu." : "Goście zobaczą jeden zamiast kilku takich samych, a Ty numer pokoju każdego gościa."} checked={Boolean(units)} onChange={onToggle} />
    {split && <p className="ui-hint">Po zapisaniu będą to osobne pokoje ({numbersText(saved.map(unit => ({ room_number: unit.number })))}). Rezerwacje zostaną tam, gdzie są. Podpisane zdjęcia trafią do swoich pokoi, a reszta zostanie przy pierwszym z nich.</p>}
    {units && <>
      <ul aria-label="Numery pokoi" className={many ? "has-notes" : ""}>{units.map((unit, index) => <li key={unit.key}>
        <input aria-label={`Numer pokoju ${index + 1}`} maxLength={12} autoComplete="off" value={unit.number} onChange={event => edit(unit.key, { number: event.target.value })} />
        {many && <input className="cal-unit-note" aria-label={`Czym różni się pokój ${unit.number}`} maxLength={120} autoComplete="off" placeholder={index ? "czym się różni" : "np. widok na staw, parter"} value={unit.note} onChange={event => edit(unit.key, { note: event.target.value })} />}
        <button type="button" aria-label={`Usuń pokój ${unit.number}`} disabled={units.length < 2} onClick={() => onChange(units.filter(other => other.key !== unit.key))}><AppIcon name="trash" size={16} /></button>
      </li>)}
        <li><button type="button" className="secondary-button" disabled={units.length >= 40} onClick={() => onChange([...units, { key: crypto.randomUUID(), number: nextNumber(units.map(unit => unit.number)), note: "" }])}><AppIcon name="add" size={16} /><span>Dodaj numer</span></button></li></ul>
      {error ? <p className="ui-error" role="alert">{error}</p> : <p className="ui-hint">Wpisz prawdziwe numery z drzwi albo nazwy, np. „poddasze”. {many ? "Obok możesz dopisać, czym pokój się różni, np. widokiem. Wtedy goście zobaczą, który jest który." : name.trim() ? `Gość zobaczy samo „${name.trim()}”.` : ""}</p>}
      {shown && <Switch label="Gość może wybrać pokój" description={pick ? "Przy rezerwacji wskaże konkretny numer albo zostawi wybór Tobie." : "Goście widzą różnice, ale pokój przydzielamy my."} checked={pick} onChange={onPick} />}
      {joined.length > 0 && <p className="ui-hint">{joined.length === 1 ? "Z listy dołączy" : "Z listy dołączą"}: {joined.map(room => room.name).join(", ")}. {joined.length === 1 ? "Przejmie" : "Przejmą"} cenę, opis i zdjęcia z tej karty, a rezerwacje zostaną.</p>}
      {others.length > 0 && <label className="ui-field"><span className="ui-label">Dołącz pokój, który już masz na liście</span>
        <select value="" onChange={event => { const room = others.find(item => item.id === event.target.value); if (room) join(room); }}>
          <option value="">Wybierz pokój</option>{others.map(room => <option key={room.id} value={room.id}>{room.name}</option>)}</select>
        {!joined.length && <small className="ui-hint">Przejmie nazwę, cenę, opis i zdjęcia z tej karty. Jego rezerwacje zostaną.</small>}</label>}
    </>}
  </div>;
}
