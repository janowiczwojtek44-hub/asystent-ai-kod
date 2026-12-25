"use client";

import type { Dispatch, SetStateAction } from "react";
import AppIcon from "@/app/app-icon";
import { tradeIcon } from "@/app/trade-icons";
import { durationLabel } from "@/lib/booking/time.mjs";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { TRADES, tradeByKey, type Trade } from "@/lib/trades/presets.mjs";

/* Klocki pierwszego ustawienia: branża, usługi albo pokoje i ludzie. Te same w kalendarzu i w pierwszych krokach nowej firmy. */

export type ServiceRow = { id: number; on: boolean; name: string; minutes: number; priceGr: number | null; preset: string };
export type RoomRow = { id: number; on: boolean; name: string; capacity: number; priceGr: number | null };
/** Osoba, stanowisko albo stolik; miejsca liczą się tylko przy stolikach. */
export type StaffRow = { id: number; name: string; seats: number };
const hasSeats = (trade: Trade) => trade.key === "gastronomia";
const DURATIONS = [15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240, 300, 360, 420, 480, 600, 720];

export const serviceRows = (key: string): ServiceRow[] => tradeByKey(key).services.map((service, index) => ({ id: index, on: index < 5, name: service.name, minutes: service.duration_min, priceGr: null, preset: service.name }));
export const roomRows = (key: string): RoomRow[] => (tradeByKey(key).rooms || []).map((room, index) => ({ id: index, on: index === 0, name: room.name, capacity: room.capacity, priceGr: null }));
/** Pytanie nad listą usług. W restauracji goście rezerwują stolik, a nie usługę. */
export const askServices = (trade: Trade) => hasSeats(trade) ? "Co można zarezerwować?" : "Co robisz i ile to trwa?";
export const picked = <T extends { on: boolean; name: string }>(rows: T[]) => rows.filter(row => row.on && row.name.trim());

/** Dane dla `POST /api/booking` z akcją „setup”. */
export function setupBody({ trade, online, services, rooms, staff }: { trade: Trade; online: boolean; services: ServiceRow[]; rooms: RoomRow[]; staff: StaffRow[] }) {
  const stays = trade.mode === "stays";
  return {
    action: "setup", trade: trade.key, online, fields: trade.fields,
    resources: stays ? picked(rooms).map(room => ({ kind: "room", name: room.name, capacity: room.capacity, price_gr: room.priceGr }))
      : staff.filter(row => row.name.trim()).map(row => ({ kind: trade.staff.kind, name: row.name.trim(), capacity: hasSeats(trade) ? row.seats : 1 })),
    services: stays ? [] : picked(services).map(row => {
      const preset = trade.services.find(service => service.name === row.preset);
      return { name: row.name, duration_min: row.minutes, price_gr: row.priceGr, place: preset?.place || "onsite", capacity: preset?.capacity || 1, prep_note: preset?.prep_note || "", recall_days: preset?.recall_days ?? null };
    }),
  };
}

export function TradePicker({ value, onChange, label = "Branża" }: { value: string | null; onChange: (key: string) => void; label?: string }) {
  return <div className="cal-trades" role="radiogroup" aria-label={label}>{TRADES.map(item => <button key={item.key} type="button" role="radio" aria-checked={item.key === value} onClick={() => onChange(item.key)}><AppIcon name={tradeIcon(item.key)} size={20} /><span>{item.name}</span></button>)}</div>;
}

export function ServiceList({ rows, onChange }: { rows: ServiceRow[]; onChange: Dispatch<SetStateAction<ServiceRow[]>> }) {
  const change = (id: number, values: Partial<ServiceRow>) => onChange(current => current.map(row => row.id === id ? { ...row, ...values } : row));
  return <><div className="cal-setup-list">{rows.map(row => <div key={row.id} className={row.on ? "" : "is-off"}>
    <input type="checkbox" checked={row.on} aria-label={`Dodaj: ${row.name || "usługa"}`} onChange={event => change(row.id, { on: event.target.checked })} />
    <input className="is-name" aria-label="Nazwa usługi" maxLength={120} value={row.name} placeholder="Nazwa usługi" onChange={event => change(row.id, { name: event.target.value, on: true })} />
    <select aria-label={`Czas: ${row.name}`} value={row.minutes} onChange={event => change(row.id, { minutes: Number(event.target.value) })}>{DURATIONS.map(value => <option key={value} value={value}>{durationLabel(value)}</option>)}</select>
    <PriceCell label={`Cena: ${row.name}`} value={row.priceGr} onChange={priceGr => change(row.id, { priceGr })} />
  </div>)}</div>
  <button type="button" className="text-button" onClick={() => onChange(current => [...current, { id: Date.now(), on: true, name: "", minutes: 60, priceGr: null, preset: "" }])}><AppIcon name="add" size={16} /><span>Dodaj własną usługę</span></button></>;
}

export function RoomList({ rows, onChange }: { rows: RoomRow[]; onChange: Dispatch<SetStateAction<RoomRow[]>> }) {
  const change = (id: number, values: Partial<RoomRow>) => onChange(current => current.map(row => row.id === id ? { ...row, ...values } : row));
  return <><div className="cal-setup-list">{rows.map(row => <div key={row.id} className={row.on ? "" : "is-off"}>
    <input type="checkbox" checked={row.on} aria-label={`Dodaj: ${row.name || "pokój"}`} onChange={event => change(row.id, { on: event.target.checked })} />
    <input className="is-name" aria-label="Nazwa" maxLength={80} value={row.name} placeholder="np. Domek nad stawem" onChange={event => change(row.id, { name: event.target.value, on: true })} />
    <select aria-label={`Liczba gości: ${row.name}`} value={row.capacity} onChange={event => change(row.id, { capacity: Number(event.target.value) })}>{Array.from({ length: 20 }, (_, index) => <option key={index} value={index + 1}>do {index + 1} os.</option>)}</select>
    <PriceCell label={`Cena za noc: ${row.name}`} value={row.priceGr} placeholder="zł za noc" onChange={priceGr => change(row.id, { priceGr })} />
  </div>)}</div>
  <button type="button" className="text-button" onClick={() => onChange(current => [...current, { id: Date.now(), on: true, name: "", capacity: 2, priceGr: null }])}><AppIcon name="add" size={16} /><span>Dodaj kolejny</span></button></>;
}

export function StaffList({ trade, value, onChange }: { trade: Trade; value: StaffRow[]; onChange: Dispatch<SetStateAction<StaffRow[]>> }) {
  const add = () => onChange(current => [...current, { id: Date.now(), name: "", seats: current.at(-1)?.seats || 4 }]);
  const change = (id: number, values: Partial<StaffRow>) => onChange(current => current.map(row => row.id === id ? { ...row, ...values } : row));
  return <div className="ui-field"><span className="ui-label">{trade.staff.many}</span><p className="ui-hint">{trade.staff.hint}</p>
    {value.map((row, index) => <div key={row.id} className="cal-staff-row">
      <input aria-label={`${trade.staff.one} ${index + 1}`} maxLength={80} placeholder={trade.staff.example} value={row.name} autoFocus={index === value.length - 1 && !row.name} onChange={event => change(row.id, { name: event.target.value })} onKeyDown={event => { if (event.key === "Enter" && row.name.trim()) { event.preventDefault(); add(); } }} />
      {hasSeats(trade) && <select aria-label={`Liczba miejsc: ${row.name || `${trade.staff.one} ${index + 1}`}`} value={row.seats} onChange={event => change(row.id, { seats: Number(event.target.value) })}>{Array.from({ length: 20 }, (_, seats) => <option key={seats} value={seats + 1}>{seats + 1} {pluralPl(seats + 1, ["miejsce", "miejsca", "miejsc"])}</option>)}</select>}
      <button type="button" className="text-button" aria-label={`Usuń ${row.name || "pozycję"}`} onClick={() => onChange(current => current.filter(item => item.id !== row.id))}>Usuń</button>
    </div>)}
    <button type="button" className="text-button" onClick={add}><AppIcon name="add" size={16} /><span>Dodaj {trade.staff.acc}</span></button></div>;
}

/** Cena w jednej linii listy, bez osobnej etykiety. */
function PriceCell({ label, value, placeholder = "cena, zł", onChange }: { label: string; value: number | null; placeholder?: string; onChange: (value: number | null) => void }) {
  return <input className="is-price" inputMode="decimal" aria-label={label} placeholder={placeholder} defaultValue={value === null ? "" : String(value / 100).replace(".", ",")} onChange={event => { const amount = Number(event.target.value.replace(/\s/g, "").replace(",", ".")); onChange(event.target.value.trim() && Number.isFinite(amount) && amount >= 0 ? Math.round(amount * 100) : null); }} />;
}
