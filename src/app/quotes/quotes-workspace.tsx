"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button, Combobox, SelectCards, Switch, TextField, useToast } from "@/app/ui";
import Drawer from "@/app/ui/drawer";
import { PaneHead, RowIcon, TileGroup } from "@/app/ui/workspace";
import { calculateQuote, describeTotal, formatPln, type QuoteService } from "@/lib/quotes/engine.mjs";
import { api, errorText } from "@/app/calendar/api";
import { CHANNEL_LABELS, NEEDS_OWNER, STATUS_LABELS, STATUS_TONE } from "@/app/quotes/labels";
import QuotePane from "@/app/quotes/quote-pane";

export type QuoteListItem = {
  id: string; number: string; status: string; service_name: string; customer_name: string; channel: string; gross_gr: number | null;
  range_min_gross_gr: number | null; created_at: string; sent_at: string | null; responded_at: string | null; customer_message: string; manual_price: boolean;
};
/** Od tego, co czeka na właściciela, do spraw zamkniętych. Każda oferta jest dokładnie w jednej grupie. */
const GROUPS: Array<{ title: string; statuses: string[] }> = [
  { title: "Do decyzji", statuses: NEEDS_OWNER }, { title: "U klienta", statuses: ["szkic", "wyslana", "otwarta"] },
  { title: "Przyjęte", statuses: ["zaakceptowana"] }, { title: "Zamknięte", statuses: ["odrzucona", "wygasla"] },
];
const amount = (quote: QuoteListItem) => quote.gross_gr == null ? "" : quote.range_min_gross_gr != null && quote.range_min_gross_gr !== quote.gross_gr ? `do ${formatPln(quote.gross_gr)}` : formatPln(quote.gross_gr);
const day = (value: string) => new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short" }).format(new Date(value));

/** Oferty dla klientów jak kartki na biurku: kto, za co i ile. Kliknięta oferta wysuwa się z boku. Kwoty zawsze liczy cennik. */
export default function QuotesWorkspace({ quotes, services, canManage, hasPricing, openId, creating, onCreating }: { quotes: QuoteListItem[]; services: QuoteService[]; canManage: boolean; hasPricing: boolean; openId: string; creating: boolean; onCreating: (value: boolean) => void }) {
  const [open, setOpen] = useState(openId);

  return <>
    {GROUPS.map(group => <TileGroup key={group.title} title={group.title} items={quotes.filter(quote => group.statuses.includes(quote.status))}>{quote => <button key={quote.id} type="button" className="tile offer" aria-haspopup="dialog" onClick={() => setOpen(quote.id)}>
          <span className="offer-top"><span>{quote.number}</span><time dateTime={quote.created_at}>{CHANNEL_LABELS[quote.channel] || quote.channel}, {day(quote.created_at)}</time></span>
          <strong>{quote.customer_name || "Klient"}</strong>
          <span className="offer-what">{quote.service_name || "Zapytanie o wycenę"}</span>
          <span className="offer-end">
            <span className={`ws-state is-${quote.customer_message ? "wait" : STATUS_TONE[quote.status] || "idle"}`}>{quote.customer_message ? "Klient zadał pytanie" : STATUS_LABELS[quote.status] || quote.status}</span>
            {amount(quote) && <b>{amount(quote)}</b>}
          </span>
        </button>}</TileGroup>)}
    {!quotes.length && <div className="ws-card"><div className="ws-empty"><strong>Nie ma jeszcze ofert</strong>
      <p>{hasPricing ? "Pojawią się same, gdy klient poprosi o ofertę w skrzynce. Możesz też utworzyć ją ręcznie." : "Najpierw dodaj usługi do cennika w zakładce „Usługi i ceny”."}</p>
      {hasPricing && canManage && <Button variant="primary" onClick={() => onCreating(true)}>Utwórz pierwszą ofertę</Button>}</div></div>}

    {creating && <Drawer label="Nowa oferta" onClose={() => onCreating(false)}><NewQuote services={services} onBack={() => onCreating(false)} onCreated={id => { onCreating(false); setOpen(id); }} /></Drawer>}
    {open && !creating && <Drawer key={open} label="Oferta" onClose={() => setOpen("")}><QuotePane id={open} name={quotes.find(quote => quote.id === open)?.customer_name} canManage={canManage} onBack={() => setOpen("")} /></Drawer>}
  </>;
}

const decimal = (value: number) => String(value).replace(".", ",");
const numberHint = (min?: number, max?: number) => max != null ? min ? `Od ${decimal(min)} do ${decimal(max)}` : `Najwyżej ${decimal(max)}` : min != null && min > 1 ? `Co najmniej ${decimal(min)}` : undefined;

export function ParamInputs({ service, values, onChange }: { service: QuoteService; values: Record<string, unknown>; onChange: (key: string, value: unknown) => void }) {
  return <>{service.parameters.map(param => {
    const label = `${param.label}${param.required ? "" : " (opcjonalnie)"}`;
    if (param.type === "boolean") return <Switch key={param.key} label={param.label} checked={values[param.key] === true} onChange={checked => onChange(param.key, checked)} />;
    if (param.type === "choice" && param.options && param.options.length <= 4) return <SelectCards key={param.key} label={label} columns={param.options.length > 2 ? 3 : 2} value={String(values[param.key] ?? "")} onChange={value => onChange(param.key, value)} options={param.options.map(option => ({ value: option, title: option }))} />;
    if (param.type === "choice") return <Combobox key={param.key} label={label} value={String(values[param.key] ?? "")} onChange={value => onChange(param.key, value)} options={(param.options || []).map(option => ({ value: option, label: option }))} />;
    return <TextField key={param.key} label={label} required={param.required} inputMode={param.type === "number" ? "decimal" : undefined} value={String(values[param.key] ?? "")} onChange={value => onChange(param.key, value)}
      hint={param.type === "number" ? numberHint(param.min, param.max) : undefined}
      validate={value => param.type === "number" && value && !/^\d+([.,]\d+)?$/.test(value.trim()) ? "Wpisz liczbę, np. 12,5." : null} />;
  })}</>;
}

function NewQuote({ services, onBack, onCreated }: { services: QuoteService[]; onBack: () => void; onCreated: (id: string) => void }) {
  const router = useRouter(), toast = useToast();
  const [serviceId, setServiceId] = useState(services[0]?.id || ""), [values, setValues] = useState<Record<string, unknown>>({}), [customerName, setCustomerName] = useState(""), [customerContact, setCustomerContact] = useState(""), [busy, setBusy] = useState(false);
  const service = services.find(item => item.id === serviceId), preview = service ? calculateQuote(service, values, {}) : null;
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!service) return;
    setBusy(true);
    try {
      const { quote } = await api<{ quote: { id: string; number: string } }>("POST", "/api/quotes", { serviceId, params: values, customerName, customerContact });
      toast({ message: `Utworzono ofertę ${quote.number}. Sprawdź i wyślij klientowi.` });
      onCreated(quote.id);
      router.refresh();
    } catch (error) { toast({ message: errorText(error), tone: "error" }); setBusy(false); }
  }
  return <form className="ws-pane" onSubmit={submit} noValidate aria-label="Nowa oferta">
    <PaneHead onBack={onBack} icon={<RowIcon icon="receipt-2" tone="accent" size={42} />} title="Nowa oferta" sub="Kwotę policzy cennik" />
    <div className="ws-body">
      <section className="ws-block"><h3>Klient</h3>
        <div className="two-col">
          <TextField label="Klient" required autoComplete="name" value={customerName} onChange={setCustomerName} />
          <TextField label="E-mail lub telefon" value={customerContact} onChange={setCustomerContact} />
        </div>
      </section>
      <section className="ws-block"><h3>Co wyceniamy</h3>
        <Combobox label="Usługa z cennika" required value={serviceId} onChange={value => { setServiceId(value); setValues({}); }} options={services.map(item => ({ value: item.id, label: item.name, hint: item.description }))} />
        {service && <ParamInputs service={service} values={values} onChange={(key, value) => setValues(current => ({ ...current, [key]: value }))} />}
      </section>
    </div>
    <div className="ws-dock is-save">
      <p>{preview?.ok ? <>Kwota oferty: <strong className="price">{describeTotal(preview)}</strong></> : "Uzupełnij dane, a kwota policzy się sama."}</p>
      <div><Button onClick={onBack}>Anuluj</Button><Button type="submit" variant="primary" loading={busy} disabled={!preview?.ok || !customerName.trim()}>Utwórz ofertę</Button></div>
    </div>
  </form>;
}
