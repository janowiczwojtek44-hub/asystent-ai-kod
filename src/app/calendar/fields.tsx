"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { minutesInput, parseTime, WEEKDAY_NAMES } from "@/lib/booking/time.mjs";
import type { HoursRow } from "@/lib/booking/slots.mjs";
import type { BookingConfig, BookingSettings } from "@/lib/booking/types";

export type SaveConfig = (body: Record<string, unknown>) => Promise<BookingConfig | null>;
export type PatchSettings = (values: Partial<BookingSettings>) => Promise<boolean>;
export const TONES = [0, 1, 2, 3, 4, 5, 6, 7];

/** Pole tekstowe, które zapisuje się samo po wyjściu z niego. */
export function AutoText({ label, hint, value, onSave, multiline = false, rows = 3, maxLength, placeholder, type = "text", prefix }: {
  label: ReactNode; hint?: ReactNode; value: string; onSave: (value: string) => Promise<boolean>; multiline?: boolean; rows?: number; maxLength: number; placeholder?: string; type?: string; prefix?: string;
}) {
  const id = useId(), [text, setText] = useState(value), [failed, setFailed] = useState(false);
  useEffect(() => setText(value), [value]);
  const save = async () => { if (text.trim() !== value.trim()) setFailed(!await onSave(text.trim())); else setText(value); };
  const common = { id, value: text, maxLength, placeholder, onBlur: () => void save(), "aria-invalid": failed || undefined };
  return <div className={`ui-field ${failed ? "has-error" : ""}`}>
    <label className="ui-label" htmlFor={id}>{label}</label>
    {multiline ? <textarea {...common} rows={rows} onChange={event => { setText(event.target.value); setFailed(false); }} />
      : <div className={prefix ? "cal-prefixed" : ""}>{prefix && <span>{prefix}</span>}<input {...common} type={type} autoComplete="off" onChange={event => { setText(event.target.value); setFailed(false); }} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); void save(); } }} /></div>}
    {hint && <p className="ui-hint">{hint}</p>}
  </div>;
}

export function Choice<T extends string | number>({ label, hint, value, options, onChange }: { label: ReactNode; hint?: ReactNode; value: T; options: Array<{ value: T; label: string }>; onChange: (value: T) => void }) {
  const id = useId(), list = options.some(option => option.value === value) ? options : [...options, { value, label: String(value) }];
  return <div className="ui-field"><label className="ui-label" htmlFor={id}>{label}</label>
    <select id={id} value={String(value)} onChange={event => { const next = list.find(option => String(option.value) === event.target.value); if (next) onChange(next.value); }}>{list.map(option => <option key={String(option.value)} value={String(option.value)}>{option.label}</option>)}</select>
    {hint && <p className="ui-hint">{hint}</p>}</div>;
}

export function TonePicker({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  return <div className="ui-field"><span className="ui-label">Kolor w kalendarzu</span><div className="cal-tones" role="radiogroup" aria-label="Kolor w kalendarzu">{TONES.map(tone => <button key={tone} type="button" role="radio" aria-checked={tone === value} aria-label={`Kolor ${tone + 1}`} style={{ background: `var(--tone-${tone})` }} onClick={() => onChange(tone)} />)}</div></div>;
}

const clock = (value: string | null, fallback: string) => { const minutes = parseTime(value); return minutes === null ? fallback : minutesInput(minutes); };

/** Godziny pracy na siedem dni. Pierwszy otwarty dzień można jednym kliknięciem skopiować na dni robocze. */
export function HoursEditor({ value, onChange }: { value: HoursRow[]; onChange: (rows: HoursRow[]) => void }) {
  const rows = [1, 2, 3, 4, 5, 6, 7].map(weekday => value.find(row => row.weekday === weekday) || { weekday, is_open: false, opens_at: "09:00", closes_at: "17:00" });
  const change = (weekday: number, values: Partial<HoursRow>) => onChange(rows.map(row => row.weekday === weekday ? { ...row, ...values } : row));
  const first = rows.find(row => row.is_open), copies = first ? rows.filter(row => row.weekday <= 5 && row.weekday !== first.weekday && (!row.is_open || row.opens_at !== first.opens_at || row.closes_at !== first.closes_at)) : [];
  return <div className="cal-hours">
    {rows.map(row => <div key={row.weekday} className={row.is_open ? "" : "is-off"}>
      <button type="button" role="switch" className="ui-switch" aria-checked={row.is_open} aria-label={`${WEEKDAY_NAMES[row.weekday - 1]}: ${row.is_open ? "otwarte" : "zamknięte"}`} onClick={() => change(row.weekday, { is_open: !row.is_open, opens_at: row.opens_at || "09:00", closes_at: row.closes_at || "17:00" })}><span /></button>
      <strong>{WEEKDAY_NAMES[row.weekday - 1]}</strong>
      {row.is_open ? <span className="cal-hours-range"><input type="time" step={300} aria-label={`${WEEKDAY_NAMES[row.weekday - 1]} od`} value={clock(row.opens_at, "09:00")} onChange={event => event.target.value && change(row.weekday, { opens_at: event.target.value })} /><i>do</i><input type="time" step={300} aria-label={`${WEEKDAY_NAMES[row.weekday - 1]} do`} value={clock(row.closes_at, "17:00")} onChange={event => event.target.value && change(row.weekday, { closes_at: event.target.value })} /></span> : <span className="cal-hours-range">zamknięte</span>}
    </div>)}
    {copies.length > 0 && first && <button type="button" className="text-button" onClick={() => onChange(rows.map(row => row.weekday <= 5 ? { ...row, is_open: true, opens_at: first.opens_at, closes_at: first.closes_at } : row))}>Ustaw {clock(first.opens_at, "09:00")}–{clock(first.closes_at, "17:00")} od poniedziałku do piątku</button>}
  </div>;
}
export const hoursPayload = (rows: HoursRow[]) => [1, 2, 3, 4, 5, 6, 7].map(weekday => { const row = rows.find(item => item.weekday === weekday); return { weekday, is_open: Boolean(row?.is_open), opens_at: clock(row?.opens_at || null, "09:00"), closes_at: clock(row?.closes_at || null, "17:00") }; });
