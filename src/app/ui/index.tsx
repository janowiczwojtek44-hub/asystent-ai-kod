"use client";

/**
 * Shared UI kit (design system „Recepcja”): one place for buttons, fields with
 * masks, combobox, OTP, stepper, date field, select cards, iOS switch, skeleton,
 * toast with „Cofnij” and stat tiles. Styles live in ./ui.css and use theme.css tokens.
 */
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";
import Leaves from "@/app/ui/leaves";
import OnTop from "@/app/ui/on-top";
import { ERRORS, MASKS, PLACEHOLDERS, VALIDATORS, type MaskKind } from "@/lib/ui/masks.mjs";

const cx = (...names: Array<string | false | null | undefined>) => names.filter(Boolean).join(" ");

/* ---------- Button ---------- */
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "destructive" | "link"; loading?: boolean; block?: boolean };
export function Button({ variant = "secondary", loading = false, block = false, className, children, disabled, type = "button", ...rest }: ButtonProps) {
  return <button type={type} className={cx("ui-button", `ui-button--${variant}`, block && "ui-button--block", loading && "is-loading", className)} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>
    {loading && <span className="ui-spinner" aria-hidden="true" />}<span>{children}</span>
  </button>;
}

/* ---------- Field (label above, hint, inline error) ---------- */
export function Field({ label, hint, error, required, htmlFor, children, className }: { label: ReactNode; hint?: ReactNode; error?: string | null; required?: boolean; htmlFor?: string; children: ReactNode; className?: string }) {
  return <div className={cx("ui-field", error && "has-error", className)}>
    <label className="ui-label" htmlFor={htmlFor}>{label}{required && <span className="ui-required" aria-hidden="true"> *</span>}</label>
    {children}
    {error ? <p className="ui-error" id={htmlFor ? `${htmlFor}-error` : undefined} role="alert">{error}</p> : hint ? <p className="ui-hint" id={htmlFor ? `${htmlFor}-hint` : undefined}>{hint}</p> : null}
  </div>;
}

/** Text input validated on blur (never while typing). */
export function TextField({ label, hint, required, validate, value, onChange, className, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { label: ReactNode; hint?: ReactNode; value: string; onChange: (value: string) => void; validate?: (value: string) => string | null }) {
  const id = useId();
  const [error, setError] = useState<string | null>(null);
  const check = (text: string) => setError(required && !text.trim() ? "To pole jest wymagane." : validate ? validate(text) : null);
  return <Field label={label} hint={hint} error={error} required={required} htmlFor={id} className={className}>
    <input id={id} value={value} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
      onChange={event => { onChange(event.target.value); if (error) setError(null); }} onBlur={event => check(event.target.value)} {...rest} />
  </Field>;
}

/* ---------- Masked input ---------- */
const INPUT_MODE: Record<MaskKind, "numeric" | "tel" | "decimal"> = { date: "numeric", phone: "tel", postal: "numeric", nip: "numeric", money: "decimal" };
export function MaskedInput({ mask, label, hint, value, onChange, required, suffix, id: idProp, ...rest }: Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value"> & { mask: MaskKind; label: ReactNode; hint?: ReactNode; value: string; onChange: (value: string) => void; suffix?: string }) {
  const autoId = useId();
  const id = idProp || autoId;
  const [error, setError] = useState<string | null>(null);
  const validate = (text: string) => {
    if (!text) return setError(required ? "To pole jest wymagane." : null);
    setError(VALIDATORS[mask](text) ? null : ERRORS[mask]);
  };
  return <Field label={label} hint={hint ?? `Format: ${PLACEHOLDERS[mask]}`} error={error} required={required} htmlFor={id}>
    <div className={cx("ui-input-wrap", suffix && "has-suffix")}>
      <input id={id} inputMode={INPUT_MODE[mask]} autoComplete={mask === "phone" ? "tel" : mask === "postal" ? "postal-code" : "off"} value={value}
        placeholder={PLACEHOLDERS[mask]} aria-invalid={Boolean(error) || undefined} aria-describedby={error ? `${id}-error` : `${id}-hint`}
        onChange={event => { onChange(MASKS[mask](event.target.value)); if (error) setError(null); }} onBlur={event => validate(event.target.value)} {...rest} />
      {suffix && <span className="ui-suffix" aria-hidden="true">{suffix}</span>}
    </div>
  </Field>;
}

/** Money in grosze; shows „1 250,00” with the „zł” suffix. */
export function MoneyInput({ label, hint, valueGr, onChange, required, id }: { label: ReactNode; hint?: ReactNode; valueGr: number | null; onChange: (gr: number | null) => void; required?: boolean; id?: string }) {
  const toText = (gr: number | null) => gr == null ? "" : MASKS.money((gr / 100).toFixed(2).replace(".", ","));
  const [text, setText] = useState(toText(valueGr));
  useEffect(() => { setText(current => (parseMoney(current) === valueGr ? current : toText(valueGr))); }, [valueGr]);
  return <MaskedInput mask="money" id={id} label={label} hint={hint ?? "Kwota w złotych, np. 1 250,00"} value={text} required={required} suffix="zł"
    onChange={next => { setText(next); onChange(parseMoney(next)); }} />;
}
function parseMoney(text: string) {
  const clean = text.replace(/\s/g, "").replace(",", ".");
  if (!clean) return null;
  const value = Number(clean);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

/* ---------- Date field: typed dd.mm.rrrr + native picker ---------- */
export function DateField({ label, hint, value, onChange, required }: { label: ReactNode; hint?: ReactNode; value: string; onChange: (value: string) => void; required?: boolean }) {
  const picker = useRef<HTMLInputElement>(null);
  const iso = /^(\d{2})\.(\d{2})\.(\d{4})$/.exec(value);
  return <div className="ui-date">
    <MaskedInput mask="date" label={label} hint={hint} value={value} onChange={onChange} required={required} />
    <button type="button" className="ui-date-button" aria-label="Wybierz datę z kalendarza" onClick={() => { const node = picker.current; if (!node) return; try { node.showPicker(); } catch { node.click(); } }}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" /></svg>
    </button>
    <input ref={picker} type="date" tabIndex={-1} aria-hidden="true" className="ui-date-native" value={iso ? `${iso[3]}-${iso[2]}-${iso[1]}` : ""}
      onChange={event => { const [y, m, d] = event.target.value.split("-"); if (y && m && d) onChange(`${d}.${m}.${y}`); }} />
  </div>;
}

/* ---------- Stepper ---------- */
export function Stepper({ label, hint, value, onChange, min = 0, max = 999, step = 1, unit }: { label: ReactNode; hint?: ReactNode; value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number; unit?: string }) {
  const id = useId();
  const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next / step) * step));
  // Wpisywana liczba zostaje taka, jak ją ktoś pisze: puste pole nie zmienia się samo w „1”, a „13” nie powstaje z „3”.
  const [typed, setTyped] = useState<string | null>(null);
  return <Field label={label} hint={hint} htmlFor={id}>
    <div className="ui-stepper">
      <button type="button" aria-label="Zmniejsz" onClick={() => onChange(clamp(value - step))} disabled={value <= min}>−</button>
      <input id={id} type="text" inputMode="numeric" role="spinbutton" aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} value={typed ?? value}
        onChange={event => { const text = event.target.value.replace(/\D/g, "").slice(0, 6), next = Number(text); setTyped(text); if (text && next === clamp(next)) onChange(next); }}
        onBlur={() => { if (typed) onChange(clamp(Number(typed))); setTyped(null); }}
        onKeyDown={event => { const move = event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0; if (move) { event.preventDefault(); setTyped(null); onChange(clamp(value + move)); } }} />
      {unit && <span className="ui-stepper-unit">{unit}</span>}
      <button type="button" aria-label="Zwiększ" onClick={() => onChange(clamp(value + step))} disabled={value >= max}>+</button>
    </div>
  </Field>;
}

/* ---------- OTP ---------- */
export function OtpInput({ length = 6, label = "Kod weryfikacyjny", onComplete, disabled }: { length?: number; label?: string; onComplete: (code: string) => void; disabled?: boolean }) {
  const [digits, setDigits] = useState<string[]>(() => Array(length).fill(""));
  const refs = useRef<Array<HTMLInputElement | null>>([]);
  const update = (next: string[]) => { setDigits(next); if (next.every(Boolean)) onComplete(next.join("")); };
  return <fieldset className="ui-otp" disabled={disabled}>
    <legend className="ui-label">{label}</legend>
    <div className="ui-otp-boxes">{digits.map((digit, index) => <input key={index} ref={node => { refs.current[index] = node; }} inputMode="numeric" autoComplete={index === 0 ? "one-time-code" : "off"}
      aria-label={`Cyfra ${index + 1} z ${length}`} maxLength={1} value={digit}
      onChange={event => { const value = event.target.value.replace(/\D/g, "").slice(-1); const next = [...digits]; next[index] = value; update(next); if (value) refs.current[index + 1]?.focus(); }}
      onKeyDown={event => { if (event.key === "Backspace" && !digits[index]) refs.current[index - 1]?.focus(); if (event.key === "ArrowLeft") refs.current[index - 1]?.focus(); if (event.key === "ArrowRight") refs.current[index + 1]?.focus(); }}
      onPaste={event => { const pasted = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, length); if (!pasted) return; event.preventDefault(); const next = Array.from({ length }, (_, i) => pasted[i] || ""); update(next); refs.current[Math.min(pasted.length, length - 1)]?.focus(); }} />)}</div>
  </fieldset>;
}

/* ---------- Combobox (type to filter, scrollable list) ---------- */
export type ComboOption = { value: string; label: string; hint?: string };
export function Combobox({ label, hint, options, value, onChange, placeholder = "Zacznij pisać, aby wyszukać", required, emptyText = "Brak wyników — zmień wyszukiwanie." }: { label: ReactNode; hint?: ReactNode; options: ComboOption[]; value: string; onChange: (value: string) => void; placeholder?: string; required?: boolean; emptyText?: string }) {
  const id = useId();
  const selected = options.find(option => option.value === value);
  const [query, setQuery] = useState(selected?.label || "");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  useEffect(() => { if (!open) setQuery(selected?.label || ""); }, [selected?.label, open]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return !q || q === selected?.label.toLowerCase() ? options : options.filter(option => `${option.label} ${option.hint || ""}`.toLowerCase().includes(q));
  }, [options, query, selected?.label]);
  const choose = (option: ComboOption) => { onChange(option.value); setQuery(option.label); setOpen(false); };
  return <Field label={label} hint={hint} htmlFor={id} required={required}>
    <div className="ui-combobox">
      <input id={id} role="combobox" aria-expanded={open} aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={open && filtered[active] ? `${id}-opt-${active}` : undefined}
        value={query} placeholder={placeholder} autoComplete="off"
        onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 120)}
        onChange={event => { setQuery(event.target.value); setOpen(true); setActive(0); }}
        onKeyDown={event => {
          if (event.key === "ArrowDown") { event.preventDefault(); setOpen(true); setActive(index => Math.min(filtered.length - 1, index + 1)); }
          else if (event.key === "ArrowUp") { event.preventDefault(); setActive(index => Math.max(0, index - 1)); }
          else if (event.key === "Enter" && open && filtered[active]) { event.preventDefault(); choose(filtered[active]); }
          else if (event.key === "Escape") setOpen(false);
        }} />
      <svg className="ui-combobox-chevron" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
      {open && <ul className="ui-combobox-list" id={`${id}-list`} role="listbox">
        {filtered.length ? filtered.map((option, index) => <li key={option.value} id={`${id}-opt-${index}`} role="option" aria-selected={option.value === value}
          className={cx(index === active && "is-active", option.value === value && "is-selected")} onMouseDown={event => { event.preventDefault(); choose(option); }} onMouseEnter={() => setActive(index)}>
          <span>{option.label}</span>{option.hint && <small>{option.hint}</small>}
        </li>) : <li className="ui-combobox-empty" role="presentation">{emptyText}</li>}
      </ul>}
    </div>
  </Field>;
}

/* ---------- Select cards (instead of radio buttons) ---------- */
export type SelectCardOption = { value: string; title: string; description?: string; badge?: string };
export function SelectCards({ label, options, value, onChange, columns = 2 }: { label: ReactNode; options: SelectCardOption[]; value: string; onChange: (value: string) => void; columns?: 1 | 2 | 3 }) {
  const id = useId();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const move = (index: number) => { const next = (index + options.length) % options.length; refs.current[next]?.focus(); onChange(options[next].value); };
  return <div className="ui-field">
    <span className="ui-label" id={id}>{label}</span>
    <div className={cx("ui-select-cards", `cols-${columns}`)} role="radiogroup" aria-labelledby={id}>
      {options.map((option, index) => {
        const checked = option.value === value;
        return <button key={option.value} ref={node => { refs.current[index] = node; }} type="button" role="radio" aria-checked={checked} tabIndex={checked || (!value && index === 0) ? 0 : -1}
          className={cx("ui-select-card", checked && "is-checked")} onClick={() => onChange(option.value)}
          onKeyDown={event => { if (["ArrowDown", "ArrowRight"].includes(event.key)) { event.preventDefault(); move(index + 1); } if (["ArrowUp", "ArrowLeft"].includes(event.key)) { event.preventDefault(); move(index - 1); } }}>
          <span className="ui-select-card-check" aria-hidden="true" />
          <strong>{option.title}{option.badge && <em>{option.badge}</em>}</strong>
          {option.description && <span>{option.description}</span>}
        </button>;
      })}
    </div>
  </div>;
}

/* ---------- iOS switch ---------- */
export function Switch({ checked, onChange, label, description, disabled, id: idProp }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; description?: ReactNode; disabled?: boolean; id?: string }) {
  const autoId = useId();
  const id = idProp || autoId;
  return <div className={cx("ui-switch-row", disabled && "is-disabled")}>
    <span className="ui-switch-text"><label htmlFor={id}>{label}</label>{description && <small id={`${id}-desc`}>{description}</small>}</span>
    <button id={id} type="button" role="switch" aria-checked={checked} aria-describedby={description ? `${id}-desc` : undefined} disabled={disabled} className="ui-switch" onClick={() => onChange(!checked)}><span /></button>
  </div>;
}

/* ---------- Skeleton ---------- */
export function Skeleton({ lines = 3, height, className }: { lines?: number; height?: number; className?: string }) {
  if (height) return <div className={cx("ui-skeleton", className)} style={{ height }} aria-hidden="true" />;
  return <div className={cx("ui-skeleton-stack", className)} aria-hidden="true">{Array.from({ length: lines }, (_, index) => <div key={index} className="ui-skeleton" style={{ width: `${index === lines - 1 ? 62 : 100 - index * 6}%` }} />)}</div>;
}

/* ---------- Stat tile: big number + trend ---------- */
export function StatTile({ label, value, trend, hint, tone }: { label: string; value: ReactNode; trend?: { value: number; goodWhenUp?: boolean; suffix?: string } | null; hint?: ReactNode; tone?: "accent" | "signal" }) {
  const up = trend && trend.value > 0, down = trend && trend.value < 0;
  const good = trend ? (trend.goodWhenUp === false ? down : up) : false;
  return <div className={cx("ui-stat", tone && `ui-stat--${tone}`)}>
    <span className="ui-stat-label">{label}</span>
    <strong className="ui-stat-value">{value}</strong>
    {trend && trend.value !== 0 && <span className={cx("ui-stat-trend", good ? "is-good" : "is-bad")}>{up ? "▲" : "▼"} {Math.abs(trend.value)}{trend.suffix ?? "%"} <span className="sr-only">{good ? "na plus" : "na minus"}</span></span>}
    {trend && trend.value === 0 && <span className="ui-stat-trend">bez zmian</span>}
    {hint && <span className="ui-stat-hint">{hint}</span>}
  </div>;
}

/* ---------- Toast with „Cofnij” ---------- */
type Toast = { id: number; /** Zjeżdża z ekranu; zaraz zniknie z listy. */ leaving?: boolean; message: string; tone?: "ok" | "error"; actionLabel?: string; onAction?: () => void };
const ToastContext = createContext<(toast: Omit<Toast, "id" | "leaving">) => void>(() => undefined);
/** Otwarty panel zasłania resztę strony, więc komunikaty pokazują się w nim. `top`: panel, który jest teraz na wierzchu. */
const ToastListContext = createContext<{ toasts: Toast[]; hide: (id: number) => void; top?: symbol; host: (key: symbol) => () => void } | null>(null);
function ToastList({ toasts, hide }: { toasts: Toast[]; hide: (id: number) => void }) {
  return <div className="ui-toasts" role="region" aria-label="Powiadomienia" aria-live="polite">
    {toasts.map(toast => <div key={toast.id} className={cx("ui-toast", toast.tone === "error" && "is-error", toast.leaving && "is-out")} role={toast.tone === "error" ? "alert" : "status"}>
      <span>{toast.message}</span>
      {toast.onAction && <button type="button" onClick={() => { toast.onAction?.(); hide(toast.id); }}>{toast.actionLabel || "Cofnij"}</button>}
      <button type="button" className="ui-toast-close" aria-label="Zamknij powiadomienie" onClick={() => hide(toast.id)}>×</button>
    </div>)}
  </div>;
}
/** Włóż do każdego natywnego <dialog>: bez tego błąd zapisu chowa się pod panelem. */
export function ToastHost() {
  const list = useContext(ToastListContext), host = list?.host, [key] = useState(() => Symbol("panel"));
  useEffect(() => host?.(key), [host, key]);
  return list && list.top === key ? <ToastList toasts={list.toasts} hide={list.hide} /> : null;
}
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]), [hosts, setHosts] = useState<symbol[]>([]), top = hosts.at(-1);
  const host = useCallback((key: symbol) => { setHosts(current => [...current, key]); return () => setHosts(current => current.filter(item => item !== key)); }, []);
  const hide = useCallback((id: number) => {
    setToasts(current => current.map(item => item.id === id ? { ...item, leaving: true } : item));
    setTimeout(() => setToasts(current => current.filter(item => item.id !== id)), 280);
  }, []);
  const show = useCallback((toast: Omit<Toast, "id" | "leaving">) => {
    const id = Date.now() + Math.random();
    setToasts(current => [...current.slice(-2), { ...toast, id }]);
    setTimeout(() => hide(id), toast.onAction ? 8000 : 4500);
  }, [hide]);
  const list = useMemo(() => ({ toasts, hide, top, host }), [toasts, hide, top, host]);
  return <ToastContext.Provider value={show}><ToastListContext.Provider value={list}>{children}
    {!top && <ToastList toasts={toasts} hide={hide} />}
  </ToastListContext.Provider></ToastContext.Provider>;
}
export const useToast = () => useContext(ToastContext);

/* ---------- Confirm dialog (only for irreversible actions) ---------- */
export function ConfirmDialog({ open, title, body, confirmLabel, destructive, onConfirm, onCancel }: { open: boolean; title: string; body?: ReactNode; confirmLabel: string; destructive?: boolean; onConfirm: () => void; onCancel: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLButtonElement>("[data-autofocus]")?.focus();
    return () => previous?.focus();
  }, [open]);
  if (!open) return null;
  return <OnTop><div className="inbox-confirm-backdrop" role="presentation" onClick={onCancel}>
    <div ref={ref} className="inbox-confirm" role="alertdialog" aria-modal="true" aria-labelledby="ui-confirm-title" onClick={event => event.stopPropagation()}
      onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); onCancel(); } if (event.key === "Tab") { const nodes = ref.current?.querySelectorAll<HTMLButtonElement>("button"); if (!nodes?.length) return; const first = nodes[0], last = nodes[nodes.length - 1]; if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); } } }}>
      <h2 id="ui-confirm-title">{title}</h2>
      {body && <div className="ui-confirm-body">{body}</div>}
      <div className="inbox-confirm-actions">
        <Button variant="secondary" onClick={onCancel} data-autofocus={destructive ? "" : undefined}>Anuluj</Button>
        <Button variant={destructive ? "destructive" : "primary"} onClick={onConfirm} data-autofocus={destructive ? undefined : ""}>{confirmLabel}</Button>
      </div>
    </div>
    <Leaves />
  </div></OnTop>;
}

/* ---------- Grouped section (iOS-style list) ---------- */
export function Section({ title, description, children, footer }: { title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return <section className="ui-section">
    <header><h2>{title}</h2>{description && <p>{description}</p>}</header>
    <div className="ui-section-body">{children}</div>
    {footer && <footer>{footer}</footer>}
  </section>;
}
