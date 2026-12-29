"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Field, MaskedInput, MoneyInput, Section, SelectCards, Stepper, Switch, TextField, useToast } from "@/app/ui";
import Tabs from "@/app/ui/tabs";
import { calculateQuote, describeTotal, formatPln, normalizeService, type QuoteService } from "@/lib/quotes/engine.mjs";
import AppIcon from "@/app/app-icon";
import { money } from "@/lib/booking/messages.mjs";
import Drawer from "@/app/ui/drawer";
import { MoreMenu, PaneHead, RowIcon } from "@/app/ui/workspace";
import { NEEDS_OWNER } from "@/app/quotes/labels";
import QuotesWorkspace, { ParamInputs, type QuoteListItem } from "@/app/quotes/quotes-workspace";
import { api, errorText } from "@/app/calendar/api";
import { addRate, PERSON_UNITS, pricedKeys, removeRate, withMode, withUnit } from "@/lib/quotes/person-prices.mjs";
import { useConfirm } from "@/app/use-confirm";
import type { ServiceAcceptance } from "@/lib/quotes/acceptance.mjs";
import type { QuoteSettings } from "@/lib/quotes/server";
import PriceAnswers, { turnLabel } from "@/app/quotes/pricing/price-answers";

type Param = { key: string; label: string; type: "number" | "text" | "choice" | "boolean"; required: boolean; min?: number; max?: number; options?: string[] };
type Modifier = { type: "multiplier" | "surcharge" | "per_unit_over" | "discount"; label: string; percentBp?: number; amountGr?: number; param?: string; threshold?: number; when?: { param: string; equals?: string | number | boolean; gte?: number } | null };
type Draft = { id: string | null; name: string; description: string; unit: string; pricingMode: "fixed" | "range"; basePriceGr: number | null; rangeMinGr: number | null; rangeMaxGr: number | null; vatBp: number; quantityParam: string | null; timesParam: string | null; rates: Array<{ param: string; amountGr: number | null }>; parameters: Param[]; modifiers: Modifier[]; active: boolean };

const UNITS: Array<[string, string]> = [["szt", "sztuka"], ["m2", "m²"], ["mb", "metr bieżący"], ["godz", "godzina"], ["km", "kilometr"], ["kg", "kilogram"], ["dzien", "dzień"], ["osoba", "osoba"], ["doba", "doba"], ["osobodoba", "osoba za dobę"], ["projekt", "cały projekt"], ["usluga", "usługa"]];
const PER_UNIT: Record<string, string> = { szt: "za sztukę", m2: "za m²", mb: "za metr bieżący", godz: "za godzinę", km: "za kilometr", kg: "za kilogram", dzien: "za dzień", osoba: "za osobę", doba: "za dobę", osobodoba: "za osobę za dobę" };
const MODIFIER_LABELS: Record<Modifier["type"], string> = { surcharge: "Dopłata stała", multiplier: "Dopłata procentowa", per_unit_over: "Dopłata za jednostkę ponad próg", discount: "Rabat procentowy" };
const EMPTY: Draft = { id: null, name: "", description: "", unit: "m2", pricingMode: "fixed", basePriceGr: null, rangeMinGr: null, rangeMaxGr: null, vatBp: 2300, quantityParam: "ilosc", timesParam: null, rates: [], parameters: [{ key: "ilosc", label: "Ilość", type: "number", required: true, min: 1 }], modifiers: [], active: true };

const slug = (text: string) => text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "p_$1").slice(0, 40) || "parametr";

type Saved = { service: Record<string, unknown> };
function fromRow(row: Record<string, unknown>): Draft {
  return { id: String(row.id), name: String(row.name || ""), description: String(row.description || ""), unit: String(row.unit), pricingMode: row.pricing_mode === "range" ? "range" : "fixed",
    basePriceGr: Number(row.base_price_gr ?? 0), rangeMinGr: row.range_min_gr == null ? null : Number(row.range_min_gr), rangeMaxGr: row.range_max_gr == null ? null : Number(row.range_max_gr),
    vatBp: Number(row.vat_bp ?? 2300), quantityParam: row.quantity_param ? String(row.quantity_param) : null, timesParam: row.times_param ? String(row.times_param) : null, rates: (row.rates as Draft["rates"]) || [], parameters: (row.parameters as Param[]) || [], modifiers: (row.modifiers as Modifier[]) || [], active: row.active !== false };
}
function toPayload(draft: Draft) {
  return { name: draft.name, description: draft.description, unit: draft.unit, pricingMode: draft.pricingMode, basePriceGr: draft.basePriceGr ?? 0, rangeMinGr: draft.rangeMinGr, rangeMaxGr: draft.rangeMaxGr,
    vatBp: draft.vatBp, quantityParam: draft.quantityParam, timesParam: draft.timesParam, rates: draft.pricingMode === "fixed" ? draft.rates : [], parameters: draft.parameters, modifiers: draft.modifiers.map(modifier => ({ ...modifier, when: modifier.when?.param ? modifier.when : null })), active: draft.active };
}
function tryNormalize(draft: Draft): { service: QuoteService | null; error: string | null } {
  // Puste pole ceny to nie „0 zł”: bez tego asystent wysłałby darmową ofertę.
  if (draft.name.trim() && draft.pricingMode === "fixed" && draft.basePriceGr == null) return { service: null, error: "Podaj cenę usługi." };
  if (draft.name.trim() && draft.pricingMode === "range" && (draft.rangeMinGr == null || draft.rangeMaxGr == null)) return { service: null, error: "Podaj cenę od i do." };
  if (draft.name.trim() && draft.rates.some(rate => !draft.parameters.find(param => param.key === rate.param)?.label.trim())) return { service: null, error: "Wpisz, dla kogo jest każda cena." };
  // Dopłata zależna od pytania, którego już nie ma, nigdy by się nie doliczyła, a nikt by o tym nie wiedział.
  const lost = draft.modifiers.find(item => item.when?.param && !draft.parameters.some(param => param.key === item.when!.param));
  if (draft.name.trim() && lost) return { service: null, error: `Wybierz jeszcze raz, kiedy doliczać: ${lost.label || "dopłata"}.` };
  try { return { service: normalizeService({ ...toPayload(draft), id: draft.id || "draft" }), error: null }; }
  catch (error) { return { service: null, error: errorText(error, "Sprawdź definicję usługi.") }; }
}
const priceLabel = (row: Record<string, unknown>) => row.pricing_mode === "range" ? `${money(Number(row.range_min_gr)).replace(/\s*zł$/, "")} – ${money(Number(row.range_max_gr))}` : money(Number(row.base_price_gr));
/** Dopłata krótko, tak jak pod pozycją w karcie: „ekspres +20%”. */
const extraLabel = (modifier: Modifier) => {
  const value = modifier.percentBp != null && ["multiplier", "discount"].includes(modifier.type) ? `${modifier.type === "discount" ? "−" : "+"}${String(modifier.percentBp / 100).replace(".", ",")}%` : modifier.amountGr ? `+${money(modifier.amountGr)}` : "";
  return [modifier.label, value].filter(Boolean).join(" ");
};

/** Cennik, oferty i ustawienia ofert na jednym ekranie. Zaczynamy tam, gdzie coś czeka na właściciela. */
export default function PricingEditor({ initialRows, initialSettings, canManage, acceptance, quotes, services, openQuote, start }: {
  initialRows: Array<Record<string, unknown>>; initialSettings: QuoteSettings; canManage: boolean; /** Jak klienci odpowiadali na kwoty każdej usługi. */ acceptance: Record<string, ServiceAcceptance> | null; quotes: QuoteListItem[]; /** Usługi, z których można zrobić ofertę. */ services: QuoteService[]; openQuote: string; start: "services" | "offers";
}) {
  const router = useRouter();
  const toast = useToast();
  const [rows, setRows] = useState(initialRows);
  const [draft, setDraft] = useState<Draft>(initialRows[0] ? fromRow(initialRows[0]) : EMPTY);
  const [busy, setBusy] = useState(false);
  const [sample, setSample] = useState<Record<string, unknown>>({});
  const [tab, setTab] = useState<"services" | "offers" | "settings">(start), [creating, setCreating] = useState(false), [opened, setOpened] = useState(false);
  const { service, error: definitionError } = useMemo(() => tryNormalize(draft), [draft]);
  const preview = service ? calculateQuote(service, sample, {}) : null;
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft(current => ({ ...current, [key]: value }));
  const [ask, confirmDialog] = useConfirm(), known = rows.find(row => row.id === draft.id), dirty = canManage && JSON.stringify(draft) !== JSON.stringify(known ? fromRow(known) : EMPTY);
  /** Przejście do innej usługi. Wpisanych zmian nie wyrzucamy bez pytania. */
  const open = async (next: Draft) => {
    if (dirty && !await ask("Masz niezapisane zmiany w tej usłudze. Przejść dalej bez zapisu?")) return;
    setDraft(next); setSample({}); setOpened(true);
  };
  const close = async () => {
    if (dirty && !await ask("Masz niezapisane zmiany w tej usłudze. Zamknąć bez zapisu?")) return;
    setOpened(false); setDraft(known ? fromRow(known) : EMPTY);
  };

  async function save() {
    if (definitionError || !draft.name.trim()) { toast({ message: definitionError || "Podaj nazwę usługi.", tone: "error" }); return; }
    setBusy(true);
    try {
      const { service: saved } = await api<Saved>(draft.id ? "PUT" : "POST", draft.id ? `/api/quotes/services/${draft.id}` : "/api/quotes/services", toPayload(draft));
      setRows(current => draft.id ? current.map(row => row.id === draft.id ? saved : row) : [...current, saved]);
      setDraft(fromRow(saved)); setOpened(false);
      toast({ message: `Zapisano usługę „${saved.name}”.` });
      router.refresh();
    } catch (error) { toast({ message: errorText(error), tone: "error" }); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!draft.id) { setDraft(EMPTY); return; }
    if (!await ask(`Usunąć „${draft.name}” z cennika? Wysłane oferty zostaną bez zmian.`)) return;
    const removed = draft;
    try { await api("DELETE", `/api/quotes/services/${removed.id}`); } catch (error) { toast({ message: errorText(error), tone: "error" }); return; }
    setRows(current => current.filter(row => row.id !== removed.id)); setOpened(false);
    setDraft(rows.find(row => row.id !== removed.id) ? fromRow(rows.find(row => row.id !== removed.id)!) : EMPTY);
    toast({ message: `Usunięto „${removed.name}” z cennika.`, actionLabel: "Cofnij", onAction: async () => {
      try {
        const { service: saved } = await api<Saved>("POST", `/api/quotes/services/${removed.id}`, toPayload(removed));
        setRows(current => [...current, saved]); setDraft(fromRow(saved)); toast({ message: "Przywrócono usługę." });
      } catch (error) { toast({ message: errorText(error), tone: "error" }); }
    } });
  }

  const updateParam = (index: number, patch: Partial<Param>) => setDraft(current => {
    const parameters = current.parameters.map((param, i) => i === index ? { ...param, ...patch } : param);
    return { ...current, parameters };
  });
  const updateModifier = (index: number, patch: Partial<Modifier>) => set("modifiers", draft.modifiers.map((modifier, i) => i === index ? { ...modifier, ...patch } : modifier));
  const numberParams = draft.parameters.filter(param => param.type === "number"), persons = PERSON_UNITS.includes(draft.unit), priced = pricedKeys(draft), byGroup = persons && draft.pricingMode === "fixed";
  /** Każda grupa gości z własną ceną: najpierw podstawowa, potem np. dzieci. */
  const groups = byGroup ? [{ param: draft.quantityParam, amountGr: draft.basePriceGr }, ...draft.rates].map(group => ({ ...group, index: draft.parameters.findIndex(param => param.key === group.param) })).filter(group => group.index >= 0) : [];
  const setPrice = (key: string | null, value: number | null) => setDraft(current => key === current.quantityParam ? { ...current, basePriceGr: value } : { ...current, rates: current.rates.map(rate => rate.param === key ? { ...rate, amountGr: value } : rate) });

  const total = preview?.ok ? describeTotal(preview) : "", fresh = !draft.id;

  return <div className="ws">
    <h1 className="sr-only">Cennik</h1>
    {confirmDialog}
    <div className="ws-bar">
      <Tabs label="Części cennika" value={tab} onChange={next => { setTab(next); setCreating(false); }} tabs={[{ key: "services", label: "Usługi i ceny", count: rows.length }, { key: "offers", label: "Oferty", count: quotes.filter(quote => NEEDS_OWNER.includes(quote.status)).length, tone: "call" }, ...(canManage ? [{ key: "settings" as const, label: "Ustawienia ofert" }] : [])]} />
      {canManage && tab !== "settings" && <div className="ws-tools">
        {tab === "services" ? <button type="button" className="primary-button" onClick={() => void open(EMPTY)}><AppIcon name="add" size={18} />Dodaj usługę</button>
          : services.length > 0 && <button type="button" className="primary-button" onClick={() => setCreating(true)}><AppIcon name="add" size={18} />Nowa oferta</button>}
      </div>}
    </div>

    {tab === "offers" ? <QuotesWorkspace quotes={quotes} services={services} canManage={canManage} hasPricing={services.length > 0} openId={openQuote} creating={creating} onCreating={setCreating} />
      : tab === "settings" ? <SettingsForm initial={initialSettings} />
        : <>
        <section className="ws-card menu" aria-label="Usługi w cenniku">
          {rows.map(row => {
            const extras = [...((row.rates as Draft["rates"]) || []).map(rate => `${(row.parameters as Param[]).find(param => param.key === rate.param)?.label || ""} ${money(rate.amountGr || 0)}`), ...((row.modifiers as Modifier[]) || []).map(extraLabel)].filter(Boolean), per = row.quantity_param ? PER_UNIT[String(row.unit)] || "" : "", turn = turnLabel(acceptance?.[String(row.id)], per);
            return <button key={String(row.id)} type="button" className={`menu-item${row.active === false ? " is-off" : ""}`} aria-haspopup="dialog" onClick={() => void open(fromRow(row))}>
              <span className="menu-line"><strong>{String(row.name)}</strong><i aria-hidden="true" /><b>{priceLabel(row)}</b></span>
              <span className="menu-about"><span>{String(row.description || "")}{extras.length > 0 && <small>{extras.slice(0, 4).join(", ")}{extras.length > 4 && ` i jeszcze ${extras.length - 4}`}</small>}</span><span>{`netto ${per || "za całość"}`}</span></span>
              {turn && <span className="menu-turn">{turn}</span>}
              {row.active === false && <span className="ws-state">Ukryta przed AI</span>}
            </button>;
          })}
          {!rows.length && <div className="ws-empty"><strong>Cennik jest pusty</strong><p>{canManage ? "Dodaj pierwszą usługę, np. „Mycie okien”: cena za m² i dopłata za ekspres. Asystent poda klientom tylko kwoty z cennika." : "Usługi dodaje właściciel albo administrator firmy."}</p>
            {canManage && <Button variant="primary" onClick={() => void open(EMPTY)}>Dodaj usługę</Button>}</div>}
        </section>

        {opened && <Drawer label={draft.name || "Nowa usługa"} onClose={() => void close()}><section className="ws-pane" aria-label={draft.name || "Nowa usługa"}>
          <PaneHead onBack={() => void close()} icon={<RowIcon icon="receipt-2" tone={draft.active ? "accent" : "idle"} size={42} />} title={draft.name.trim() || "Nowa usługa"} sub={fresh ? "Asystent poda klientom tylko kwoty z cennika" : draft.active ? "Asystent używa tej usługi w wycenach" : "Ukryta przed AI"}
            actions={canManage && draft.id && <MoreMenu label="Więcej opcji usługi"><button type="button" className="danger-text" onClick={() => void remove()}><AppIcon name="trash" size={17} />Usuń usługę</button></MoreMenu>} />
          <div className="ws-body">
            {canManage && <>
            <Section title="Usługa">
              <TextField label="Nazwa usługi" required value={draft.name} onChange={value => set("name", value)} placeholder="np. Mycie okien" />
              <Field label="Opis dla AI i klienta" hint="Krótko: co obejmuje usługa. AI użyje tego, aby rozpoznać zapytanie." htmlFor="svc-desc"><textarea id="svc-desc" rows={2} maxLength={600} value={draft.description} onChange={event => set("description", event.target.value)} /></Field>
              <Switch label="Dostępna dla AI w wycenach" description="Wyłącz, aby ukryć usługę bez usuwania." checked={draft.active} onChange={value => set("active", value)} />
            </Section>

            <Section title="Cena">
              <SelectCards label="Sposób wyceny" value={draft.pricingMode} onChange={value => setDraft(current => withMode(current, value as Draft["pricingMode"]))} options={[
                { value: "fixed", title: "Cena stała", description: "Cena za jednostkę × ilość, plus dopłaty." },
                { value: "range", title: "Widełki", description: "Gdy potrzebne są oględziny: „od … do …”." },
              ]} />
              <div className="two-col">
                <Field label="Jednostka" htmlFor="svc-unit"><select id="svc-unit" value={draft.unit} onChange={event => { const unit = event.target.value; setDraft(current => withUnit(current, unit)); setSample({}); }}>{UNITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
                <Field label="Stawka VAT" htmlFor="svc-vat"><select id="svc-vat" value={draft.vatBp} onChange={event => set("vatBp", Number(event.target.value))}>{[2300, 800, 500, 0].map(bp => <option key={bp} value={bp}>{bp / 100}%</option>)}</select></Field>
              </div>
              {byGroup ? <>
                {groups.map((group, order) => <div key={group.param} className="price-group">
                  <TextField label={order ? "Inna cena dla" : "Dla kogo"} value={draft.parameters[group.index].label} placeholder="np. Dzieci do 3 lat" onChange={value => updateParam(group.index, { label: value })} />
                  <MoneyInput hint="" label={`Cena netto ${PER_UNIT[draft.unit]}`} valueGr={group.amountGr} onChange={value => setPrice(group.param, value)} required />
                  {order > 0 && <Button variant="link" aria-label={`Usuń cenę: ${draft.parameters[group.index].label || "bez nazwy"}`} onClick={() => setDraft(current => removeRate(current, group.param!))}>Usuń</Button>}
                </div>)}
                {draft.rates.length < 5 && draft.parameters.length < 12 && <Button onClick={() => setDraft(current => addRate(current))}>Dodaj cenę dla innej grupy</Button>}
                <p className="ui-hint">{draft.unit === "osobodoba" ? "Liczymy: cena × liczba osób × liczba dób, osobno dla każdej grupy." : "Liczymy: cena × liczba osób, osobno dla każdej grupy."} O te liczby asystent zapyta klienta sam. Cena 0 zł oznacza, że grupa nic nie płaci.</p>
              </> : draft.pricingMode === "fixed" ? <MoneyInput label={draft.quantityParam ? "Cena netto za jednostkę" : "Cena netto za usługę"} valueGr={draft.basePriceGr} onChange={value => set("basePriceGr", value)} required />
                : <div className="two-col"><MoneyInput label="Od (netto)" valueGr={draft.rangeMinGr} onChange={value => set("rangeMinGr", value)} required /><MoneyInput label="Do (netto)" valueGr={draft.rangeMaxGr} onChange={value => set("rangeMaxGr", value)} required /></div>}
              {!persons && <Field label="Od czego zależy cena" hint="Cenę mnożymy przez odpowiedź klienta na to pytanie." htmlFor="svc-qty">
                <select id="svc-qty" value={draft.quantityParam || ""} onChange={event => set("quantityParam", event.target.value || null)}><option value="">Od niczego, to cena za całość</option>{numberParams.map(param => <option key={param.key} value={param.key}>{param.label || "Nowe pytanie"}</option>)}</select>
              </Field>}
            </Section>

            {draft.id && acceptance?.[draft.id] && <PriceAnswers key={draft.id} answers={acceptance[draft.id]} per={(draft.quantityParam && PER_UNIT[draft.unit]) || ""} ranged={draft.pricingMode === "range"} />}

            <Section title="Pytania do klienta" description="O to AI dopyta klienta, zanim system policzy kwotę.">
              {draft.parameters.map((param, index) => persons && priced.has(param.key) ? null : <div key={index} className="param-row">
                <TextField label="Co klient ma podać" value={param.label} placeholder="np. Powierzchnia" onChange={value => updateParam(index, { label: value, key: param.key === draft.quantityParam ? param.key : slug(value) })} />
                <Field label="Typ odpowiedzi" htmlFor={`param-type-${index}`}><select id={`param-type-${index}`} value={param.type} onChange={event => updateParam(index, { type: event.target.value as Param["type"], options: event.target.value === "choice" ? (param.options?.length ? param.options : ["Opcja 1", "Opcja 2"]) : undefined })}>
                  <option value="number">Liczba</option><option value="boolean">Tak / nie</option><option value="choice">Wybór z listy</option><option value="text">Tekst</option></select></Field>
                <Switch label="Wymagane" checked={param.required} onChange={value => updateParam(index, { required: value })} />
                <Button variant="link" aria-label={`Usuń pytanie ${param.label}`} onClick={() => setDraft(current => ({ ...current, parameters: current.parameters.filter((_, i) => i !== index), quantityParam: current.quantityParam === param.key ? null : current.quantityParam }))}>Usuń</Button>
                {param.type === "choice" && <div style={{ gridColumn: "1 / -1" }}><OptionsField key={`${draft.id}-${index}`} options={param.options || []} onChange={options => updateParam(index, { options })} /></div>}
              </div>)}
              {draft.parameters.length < 12 && <Button onClick={() => set("parameters", [...draft.parameters, { key: `parametr_${draft.parameters.length + 1}`, label: "", type: "number", required: true }])}>Dodaj pytanie</Button>}
            </Section>

            <Section title="Dopłaty i rabaty" description="Liczymy po kolei: procent od ceny, dopłaty za jednostki ponad próg, dopłaty stałe, rabat, minimum zlecenia i VAT.">
              {draft.modifiers.map((modifier, index) => <div key={index} className="modifier-row">
                <TextField label="Nazwa w ofercie" value={modifier.label} onChange={value => updateModifier(index, { label: value })} placeholder="np. Termin ekspresowy" />
                <Field label="Rodzaj" htmlFor={`mod-type-${index}`}><select id={`mod-type-${index}`} value={modifier.type} onChange={event => updateModifier(index, { type: event.target.value as Modifier["type"] })}>{Object.entries(MODIFIER_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></Field>
                {modifier.type === "multiplier" || modifier.type === "discount"
                  ? <Stepper label="Procent" unit="%" value={(modifier.percentBp ?? 0) / 100} min={1} max={modifier.type === "discount" ? 100 : 1000} onChange={value => updateModifier(index, { percentBp: Math.round(value * 100) })} />
                  : <MoneyInput label={modifier.type === "per_unit_over" ? "Kwota za jednostkę" : "Kwota netto"} valueGr={modifier.amountGr ?? null} onChange={value => updateModifier(index, { amountGr: value ?? undefined })} />}
                <Button variant="link" aria-label={`Usuń ${modifier.label || "dopłatę"}`} onClick={() => set("modifiers", draft.modifiers.filter((_, i) => i !== index))}>Usuń</Button>
                {modifier.type === "per_unit_over" && <div className="two-col" style={{ gridColumn: "1 / -1" }}>
                  <Field label="Liczona od" htmlFor={`mod-param-${index}`}><select id={`mod-param-${index}`} value={modifier.param || ""} onChange={event => updateModifier(index, { param: event.target.value })}><option value="">Wybierz…</option>{numberParams.map(param => <option key={param.key} value={param.key}>{param.label}</option>)}</select></Field>
                  <Stepper label="Próg (bez dopłaty do)" value={modifier.threshold ?? 0} min={0} max={100000} onChange={value => updateModifier(index, { threshold: value })} />
                </div>}
                <div style={{ gridColumn: "1 / -1" }}><ConditionEditor modifier={modifier} params={draft.parameters} onChange={when => updateModifier(index, { when })} /></div>
              </div>)}
              {draft.modifiers.length < 20 && <Button onClick={() => set("modifiers", [...draft.modifiers, { type: "surcharge", label: "", when: null }])}>Dodaj dopłatę lub rabat</Button>}
            </Section>
            </>}
            {(canManage || rows.length > 0) && <Section title="Sprawdź na przykładzie" description={canManage ? "Wpisz przykładowe dane klienta. Kwota liczy się tak samo jak w ofercie." : "Wpisz, o co pyta klient, a zobaczysz kwotę taką jak w ofercie."}>
              {!draft.name.trim() ? <p className="ui-hint">Podaj nazwę i cenę usługi, a tutaj policzymy przykładową ofertę.</p> : definitionError ? <p className="ui-error">{definitionError}</p> : service && <>
                <div className="two-col"><ParamInputs service={service} values={sample} onChange={(key, value) => setSample(current => ({ ...current, [key]: value }))} /></div>
                {preview?.ok ? <table className="quote-lines"><tbody>
                  {preview.lines.map((line, index) => <tr key={index}><td>{line.label}</td><td>{formatPln(line.amountGr)}</td></tr>)}
                  <tr><td className="muted">VAT {preview.vatBp / 100}%</td><td>{formatPln(preview.vatGr)}</td></tr>
                  <tr className="total"><td>Klient zobaczy</td><td><span className="price price-lg">{total}</span></td></tr>
                </tbody></table> : <p className="ui-hint">Uzupełnij: {preview && !preview.ok ? [...preview.missing, ...Object.keys(preview.errors)].map(key => service.parameters.find(param => param.key === key)?.label || key).join(", ") : ""}.</p>}
              </>}
            </Section>}
          </div>
          {canManage && <div className="ws-dock is-save">
            <p>{definitionError && draft.name.trim() ? definitionError : total ? <>Klient zobaczy: <strong className="price">{total}</strong></> : fresh ? "Wystarczą nazwa i cena. Resztę dodasz później." : dirty ? "Masz niezapisane zmiany." : "Wszystko zapisane."}</p>
            <div><Button variant="primary" loading={busy} onClick={save} disabled={!draft.name.trim() || (!fresh && !dirty)}>{fresh ? "Dodaj do cennika" : "Zapisz zmiany"}</Button></div>
          </div>}
        </section></Drawer>}
      </>}
  </div>;
}

/** Opcje po przecinku. Pokazujemy dokładnie to, co ktoś pisze: przecinek na końcu nie może znikać, bo wtedy nie da się dopisać następnej opcji. */
function OptionsField({ options, onChange }: { options: string[]; onChange: (options: string[]) => void }) {
  const [text, setText] = useState(options.join(", "));
  return <TextField label="Opcje (oddziel przecinkami)" hint="Najwyżej 20, np. mały, średni, duży." value={text} onChange={value => { setText(value); onChange(value.split(",").map(item => item.trim()).filter(Boolean)); }} />;
}
function ConditionEditor({ modifier, params, onChange }: { modifier: Modifier; params: Param[]; onChange: (when: Modifier["when"]) => void }) {
  const when = modifier.when;
  const param = params.find(item => item.key === when?.param);
  return <div className="two-col">
    <Field label="Kiedy naliczać" htmlFor={`cond-${modifier.label}`}>
      <select id={`cond-${modifier.label}`} value={when?.param || ""} onChange={event => {
        const next = params.find(item => item.key === event.target.value);
        onChange(!next ? null : next.type === "boolean" ? { param: next.key, equals: true } : next.type === "number" ? { param: next.key, gte: 1 } : { param: next.key, equals: next.options?.[0] || "" });
      }}><option value="">Zawsze</option>{params.filter(item => item.type !== "text").map(item => <option key={item.key} value={item.key}>{`Gdy: ${item.label}`}</option>)}</select>
    </Field>
    {param?.type === "number" && <Stepper label="…jest co najmniej" value={when?.gte ?? 0} min={0} max={100000} onChange={value => onChange({ param: param.key, gte: value })} />}
    {param?.type === "choice" && <Field label="…ma wartość" htmlFor={`cond-v-${modifier.label}`}><select id={`cond-v-${modifier.label}`} value={String(when?.equals ?? "")} onChange={event => onChange({ param: param.key, equals: event.target.value })}>{(param.options || []).map(option => <option key={option}>{option}</option>)}</select></Field>}
    {param?.type === "boolean" && <p className="ui-hint" style={{ alignSelf: "center" }}>Naliczane, gdy klient odpowie „tak”.</p>}
  </div>;
}

function SettingsForm({ initial }: { initial: QuoteSettings }) {
  const toast = useToast();
  const [settings, setSettings] = useState(initial);
  const [nip, setNip] = useState(initial.taxId);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof QuoteSettings>(key: K, value: QuoteSettings[K]) => setSettings(current => ({ ...current, [key]: value }));
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try { await api("PUT", "/api/quotes/settings", { ...settings, taxId: nip }); toast({ message: "Zapisano ustawienia ofert." }); }
    catch (error) { toast({ message: errorText(error), tone: "error" }); }
    finally { setBusy(false); }
  }
  return <form className="ws-card" onSubmit={save} noValidate>
   <div className="ws-body is-columns">
    <Section title="Wysyłka ofert">
      <Switch label="Zatwierdzam każdą ofertę przed wysłaniem" description="Zalecane. Wyłącz tylko, jeśli AI w kanale działa w trybie automatycznym i ufasz cennikowi — wtedy oferty z kompletem danych wyjdą same." checked={settings.approvalRequired} onChange={value => set("approvalRequired", value)} />
      <Switch label="Przypomnienie, gdy klient nie odpowie" description="Jedno przypomnienie tym samym kanałem, z linkiem do oferty." checked={settings.followupDays != null} onChange={value => set("followupDays", value ? 3 : null)} />
      {settings.followupDays != null && <Stepper label="Wyślij przypomnienie po" unit="dniach" value={settings.followupDays} min={1} max={60} onChange={value => set("followupDays", value)} />}
      <Stepper label="Oferta ważna przez" unit="dni" value={settings.validityDays} min={1} max={365} onChange={value => set("validityDays", value)} />
      <MoneyInput label="Minimalna kwota zlecenia (netto)" hint="Gdy wycena wyjdzie niżej, oferta zostanie wyrównana do tej kwoty." valueGr={settings.minOrderGr || null} onChange={value => set("minOrderGr", value ?? 0)} />
    </Section>
    <Section title="Dane na ofercie" description={<>Logo, nazwę, adres i telefon bierzemy z <Link className="text-link" href="/company">Profilu firmy</Link>.</>}>
      <MaskedInput mask="nip" label="NIP" value={nip} onChange={setNip} />
      <TextField label="Numer konta do przelewu" value={settings.bankAccount} onChange={value => set("bankAccount", value.toUpperCase())} inputMode="numeric" autoComplete="off" />
      <TextField label="Warunki płatności" value={settings.paymentTerms} onChange={value => set("paymentTerms", value)} placeholder="np. przelew 7 dni od wykonania usługi" />
      <Field label="Dodatkowe uwagi w ofercie" htmlFor="offer-notes"><textarea id="offer-notes" rows={3} maxLength={2000} value={settings.offerNotes} onChange={event => set("offerNotes", event.target.value)} /></Field>
    </Section>
   </div>
    <div className="ws-dock is-save"><p>Te dane trafiają na każdą nową ofertę.</p><div><Button type="submit" variant="primary" loading={busy}>Zapisz ustawienia</Button></div></div>
  </form>;
}
