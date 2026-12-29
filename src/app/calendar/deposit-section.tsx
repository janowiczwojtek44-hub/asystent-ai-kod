"use client";

import { useEffect, useRef, useState } from "react";
import { MaskedInput, MoneyInput, Section, SelectCards, Switch } from "@/app/ui";
import { Segmented } from "@/app/ui/sheet";
import { Choice, type SaveConfig } from "@/app/calendar/fields";
import { bankAccount, depositFor, depositWords, formatAccount, isKeepable, refundRules, type DepositKind, type DepositMode } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/money.mjs";
import { formatPhone, normalizePhone } from "@/lib/booking/phone.mjs";
import { upper } from "@/lib/booking/view";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { BookingConfig, BookingSettings } from "@/lib/booking/types";
import type { Trade } from "@/lib/trades/presets.mjs";

const RULES_URL = "https://prawakonsumenta.uokik.gov.pl/prawo-odstapienia-od-umowy/wylaczenia-prawa-do-odstapienia/";
const PERCENTS = [10, 15, 20, 25, 30, 40, 50, 100].map(value => ({ value, label: value === 100 ? "Cała cena z góry" : `${value}% ceny` }));
const DAYS = [0, 1, 2, 3, 5, 7, 14].map(value => ({ value, label: value ? `${value} ${pluralPl(value, ["dzień", "dni", "dni"])}` : "Ten sam dzień" }));
/** Ustawienia zaliczki w trakcie zmiany. Konto i telefon trzymamy tak, jak je wpisano. */
type Draft = Pick<BookingSettings, "deposit_mode" | "deposit_percent" | "deposit_fixed_gr" | "deposit_kind" | "deposit_days" | "deposit_release" | "deposit_terms" | "pay_name"> & { account: string; blik: string };
const draftOf = (settings: BookingSettings): Draft => ({
  deposit_mode: settings.deposit_mode === "none" ? "percent" : settings.deposit_mode, deposit_percent: settings.deposit_percent, deposit_fixed_gr: settings.deposit_fixed_gr, deposit_kind: settings.deposit_kind, deposit_days: settings.deposit_days,
  deposit_release: settings.deposit_release, deposit_terms: settings.deposit_terms, pay_name: settings.pay_name, account: formatAccount(settings.pay_account), blik: formatPhone(settings.pay_blik),
});

/** Zaliczka na żywym przykładzie z oferty firmy: kwota mówi więcej niż opis zasady. */
function example(config: BookingConfig, rules: Draft) {
  const stays = config.settings?.mode === "stays", items = stays ? config.resources.filter(item => item.kind === "room" && item.is_active && !item.twin_of) : config.services.filter(item => item.is_active), w = depositWords(rules.deposit_kind);
  for (const item of items) {
    const price = item.price_gr === null ? null : stays ? item.price_gr * 2 : item.price_gr, gr = depositFor(rules, item, price);
    if (gr) return `${item.name}${price ? `${stays ? ", 2 noce" : ""} za ${money(price)}` : ""}: ${w.nom} ${money(gr)}${price && price > gr ? `, na miejscu ${money(price - gr)}` : ""}.`;
  }
  return "";
}

/** Zaliczki: ile, dokąd i na jakich zasadach. Włącza się dopiero po zapisaniu, bo bez konta albo BLIK-a klient nie miałby gdzie wpłacić. */
export default function DepositSection({ config, trade, save }: { config: BookingConfig; trade: Trade; save: SaveConfig }) {
  const settings = config.settings!, enabled = settings.deposit_mode !== "none", stays = settings.mode === "stays";
  const [draft, setDraft] = useState<Draft | null>(enabled ? draftOf(settings) : null), [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false), [errors, setErrors] = useState<{ account?: string; blik?: string; amount?: string }>({}), account = useRef<HTMLInputElement>(null);
  // Zapisane gdzie indziej (np. z karty pokoju) nie nadpisuje tego, co właśnie wpisujesz.
  useEffect(() => { if (!dirty) setDraft(settings.deposit_mode !== "none" ? draftOf(settings) : null); }, [settings, dirty]);
  const change = (values: Partial<Draft>) => { setDraft(current => current && { ...current, ...values }); setDirty(true); setErrors({}); };
  const w = depositWords(draft?.deposit_kind), keepable = isKeepable(draft?.deposit_kind), many = keepable ? "zadatki" : "zaliczki", sample = draft ? example(config, draft) : "";
  const items = stays ? config.resources.filter(item => item.kind === "room" && !item.twin_of) : config.services, unpriced = draft?.deposit_mode === "percent" ? items.filter(item => item.is_active && item.online && item.price_gr === null && item.deposit_gr === null).map(item => item.name) : [];

  const toggle = async (on: boolean) => {
    if (on) { setDraft(draftOf(settings)); setDirty(true); return; }
    setErrors({});
    if (!enabled) { setDraft(null); setDirty(false); return; }
    setSaving(true);
    if (await save({ action: "settings", settings: { deposit_mode: "none" } })) setDirty(false);
    setSaving(false);
  };
  const store = async () => {
    if (!draft) return;
    const { account: number, blik, ...rest } = draft, digits = bankAccount(number), phone = normalizePhone(blik), found: typeof errors = {};
    if (number.trim() && !digits) found.account = "W tym numerze jest literówka albo brakuje cyfr. Powinno ich być 26.";
    else if (!digits && !blik.trim()) found.account = "Podaj numer konta albo telefon do BLIK-a, żeby klient wiedział, gdzie wpłacić.";
    if (blik.trim() && !/^\+48\d{9}$/.test(phone || "")) found.blik = "Podaj polski numer telefonu: 9 cyfr.";
    if (draft.deposit_mode === "fixed" && !((draft.deposit_fixed_gr || 0) >= 100)) found.amount = "Wpisz kwotę, co najmniej 1 zł.";
    setErrors(found);
    if (Object.keys(found).length) { if (found.account) account.current?.focus(); return; }
    setSaving(true);
    if (await save({ action: "settings", settings: { ...rest, pay_account: digits || null, pay_blik: phone || null } })) setDirty(false);
    setSaving(false);
  };

  return <Section title="Zaliczki" description={stays ? "Termin czeka na wpłatę i dopiero po niej rezerwacja jest pewna. Pieniądze trafiają prosto na Twoje konto, bez pośrednika i prowizji." : "Dla usług, przy których nieobecność klienta dużo kosztuje. Pieniądze trafiają prosto na Twoje konto, bez pośrednika i prowizji."}>
    <Switch label={draft ? `Wyłącz ${many}` : "Włącz zaliczki"} description={!draft ? "Teraz rezerwacje nie wymagają wpłaty." : enabled ? "Rezerwacje, które już czekają na wpłatę, zostaną bez zmian." : "Zaczną działać, gdy uzupełnisz i zapiszesz."} checked={Boolean(draft)} disabled={saving} onChange={on => void toggle(on)} />
    {draft && <>
      <SelectCards label="Ile" columns={3} value={draft.deposit_mode} onChange={value => change({ deposit_mode: value as DepositMode })} options={[
        { value: "percent", title: "Procent ceny", description: "Kwotę policzymy sami." }, { value: "fixed", title: "Stała kwota", description: "Taka sama za każdą rezerwację." },
        { value: "chosen", title: "Tylko wybrane", description: stays ? "Kwotę wpiszesz przy danym pokoju." : "Kwotę wpiszesz przy danej usłudze." },
      ]} />
      <div className="cal-grid-2">
        {draft.deposit_mode === "percent" && <Choice label="Procent" value={draft.deposit_percent} options={PERCENTS} onChange={deposit_percent => change({ deposit_percent })} />}
        {draft.deposit_mode === "fixed" && <div><MoneyInput label="Kwota" hint={errors.amount ? "" : "Nigdy więcej niż cena."} valueGr={draft.deposit_fixed_gr} onChange={deposit_fixed_gr => change({ deposit_fixed_gr })} />{errors.amount && <p className="ui-error" role="alert">{errors.amount}</p>}</div>}
        <Choice label="Czas na wpłatę" hint="Najpóźniej dzień przed terminem." value={draft.deposit_days} options={DAYS} onChange={deposit_days => change({ deposit_days })} />
      </div>
      {sample ? <p className="cal-example">Przykład. {sample}</p> : draft.deposit_mode === "chosen" && <p className="cal-example">Żadna pozycja nie ma jeszcze kwoty. Wpiszesz ją w zakładce {stays ? "Pokoje i domki" : `Usługi i ${trade.staff.many.toLowerCase()}`}.</p>}
      {unpriced.length > 0 && <p className="ui-hint">Bez ceny nie policzymy procentu, więc tu wpłaty nie będzie: {unpriced.slice(0, 4).join(", ")}{unpriced.length > 4 ? ` i jeszcze ${unpriced.length - 4}` : ""}. Dodaj cenę albo własną kwotę.</p>}

      <SelectCards label="Na jakich zasadach" value={keepable ? "zadatek" : "zaliczka"} onChange={value => { if ((value === "zadatek") !== keepable) change({ deposit_kind: value as DepositKind }); }} options={[
        { value: "zaliczka", title: "Zaliczka", description: "Gdy rezerwacja nie dojdzie do skutku, wraca do klienta w całości, także gdy odwoła klient." },
        { value: "zadatek", title: "Zadatek", description: "Gdy odwoła klient, możesz go zatrzymać. Gdy odwołasz Ty, oddajesz go klientowi." },
      ]} />
      {keepable && <SelectCards label="Gdy to Ty odwołasz rezerwację" value={draft.deposit_kind} onChange={value => change({ deposit_kind: value as DepositKind })} options={[
        { value: "zadatek_1x", title: "Oddajesz tę samą kwotę", description: "Klient dostaje z powrotem tyle, ile wpłacił. Przeczyta o tym przed wpłatą." },
        { value: "zadatek", title: "Oddajesz podwójnie", description: "Tak mówi ustawa, gdy nie umówicie się inaczej." },
      ]} />}
      {draft.deposit_kind !== settings.deposit_kind && enabled && <p className="ui-hint">Dotyczy nowych rezerwacji. Te, które już są, zostają na zasadach z dnia zapisu.</p>}
      {!stays && <p className="ui-hint">Kto rezerwuje usługę przez internet, zwykle może zrezygnować w ciągu 14 dni i wtedy wpłata wraca. Są wyjątki, na przykład gastronomia i rozrywka w ustalonym terminie. <a className="text-link" href={RULES_URL} target="_blank" rel="noopener noreferrer">Sprawdź w UOKiK</a></p>}

      <div className={`ui-field ${errors.account ? "has-error" : ""}`}><label className="ui-label" htmlFor="deposit-account">Numer konta</label>
        <input ref={account} id="deposit-account" inputMode="numeric" autoComplete="off" maxLength={40} placeholder="26 cyfr" value={draft.account} aria-invalid={Boolean(errors.account) || undefined} aria-describedby="deposit-account-info" onChange={event => change({ account: event.target.value })} onBlur={() => { const digits = bankAccount(draft.account); if (digits && formatAccount(digits) !== draft.account) setDraft({ ...draft, account: formatAccount(digits) }); }} />
        {errors.account ? <p className="ui-error" id="deposit-account-info" role="alert">{errors.account}</p> : <p className="ui-hint" id="deposit-account-info">Zobaczy je tylko klient, który ma rezerwację. Dostanie też kod QR do aplikacji banku.</p>}
        {config.accountHint && !draft.account.trim() && <button type="button" className="text-button" onClick={() => change({ account: formatAccount(config.accountHint) })}>Wstaw konto z wycen</button>}
      </div>
      <div className="cal-grid-2">
        <label className="ui-field"><span className="ui-label">Odbiorca przelewu</span><input maxLength={70} autoComplete="off" placeholder={config.business.name || "Nazwa firmy"} value={draft.pay_name} onChange={event => change({ pay_name: event.target.value })} /></label>
        <div><MaskedInput mask="phone" label="BLIK na telefon" hint={errors.blik ? "" : "Jeśli chcesz, zamiast konta albo obok niego."} value={draft.blik} onChange={blik => change({ blik })} />{errors.blik && <p className="ui-error" role="alert">{errors.blik}</p>}</div>
      </div>
      <label className="ui-field"><span className="ui-label">Własne zasady zwrotu</span><textarea rows={3} maxLength={600} placeholder="np. Przy odwołaniu do 14 dni przed przyjazdem oddajemy całość." value={draft.deposit_terms} onChange={event => change({ deposit_terms: event.target.value })} /><small className="ui-hint">{draft.deposit_terms.trim() ? <>Klient przeczyta: „{refundRules(draft.deposit_kind, draft.deposit_terms.trim())}”</> : <>Puste pole oznacza, że klient przeczyta: „{w.note}”</>}</small></label>
      <Switch label="Zwalniaj termin, gdy nie ma wpłaty" description={draft.deposit_release ? "W południe następnego dnia roboczego odwołamy rezerwację i damy znać klientowi oraz Tobie. Zgłoszonych przelewów nie ruszamy." : "Decyzja należy do Ciebie. Dzień po terminie wyślemy przypomnienie."} checked={draft.deposit_release} onChange={deposit_release => change({ deposit_release })} />
      {dirty && <div className="cal-send"><button type="button" className="primary-button" disabled={saving} onClick={() => void store()}>{saving ? "Zapisuję…" : enabled ? "Zapisz" : `Zapisz i włącz ${many}`}</button><button type="button" className="text-button" disabled={saving} onClick={() => { setErrors({}); setDraft(enabled ? draftOf(settings) : null); setDirty(false); }}>{enabled ? "Cofnij zmiany" : "Anuluj"}</button></div>}
    </>}
  </Section>;
}

/** Zaliczka przy konkretnej usłudze lub pokoju: zasada firmy, własna kwota albo nic. value: puste = zasada, 0 = bez zaliczki. */
export function DepositChoice({ settings, value, room, onChange }: { settings: BookingSettings; value: number | null; room: boolean; onChange: (value: number | null) => void }) {
  const chosen = settings.deposit_mode === "chosen", w = depositWords(settings.deposit_kind), [own, setOwn] = useState(Boolean(value));
  if (settings.deposit_mode === "none") return null;
  const rule = settings.deposit_mode === "percent" ? `${settings.deposit_percent}% ceny` : money(settings.deposit_fixed_gr || 0), mode = own ? "own" : chosen || value === 0 ? "none" : "rule";
  return <div className="ui-field"><span className="ui-label">{upper(w.nom)}</span>
    <Segmented label={upper(w.nom)} value={mode} options={[...(chosen ? [] : [{ value: "rule" as const, label: rule }]), { value: "own" as const, label: "Własna kwota" }, { value: "none" as const, label: `Bez ${w.gen}` }]}
      onChange={next => { setOwn(next === "own"); onChange(next === "none" && !chosen ? 0 : null); }} />
    {own && <MoneyInput label="Kwota" hint={room ? "Za cały pobyt, bez względu na liczbę nocy." : "Nigdy więcej niż cena."} valueGr={value || null} onChange={onChange} />}
  </div>;
}
