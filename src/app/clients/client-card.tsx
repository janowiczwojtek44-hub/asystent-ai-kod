"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AppIcon from "@/app/app-icon";
import { VisitRow } from "@/app/calendar/agenda";
import { api, errorText } from "@/app/calendar/api";
import { SendButtons } from "@/app/calendar/composer";
import { rememberDraft } from "@/app/calendar/draft";
import ClientForm, { clientBody } from "@/app/clients/client-form";
import { Skeleton, Switch, useToast } from "@/app/ui";
import { MoreMenu, PaneHead, PersonIcon } from "@/app/ui/workspace";
import { useConfirm } from "@/app/use-confirm";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { money } from "@/lib/booking/messages.mjs";
import { dayKey, formatDay } from "@/lib/booking/time.mjs";
import { inviteText, resourceName, routeUrl, visitTitle } from "@/lib/booking/view";
import type { BookingConfig, ClientOverview, ClientRow, Visit } from "@/lib/booking/types";
import { pluralPl } from "@/lib/plural-pl.mjs";
import type { Trade } from "@/lib/trades/presets.mjs";

type Card = { client: ClientRow; visits: Visit[] };
const upper = (text: string) => text.replace(/^./, letter => letter.toUpperCase());

/** Karta klienta w wysuwanym panelu: kontakt, terminy, notatki, zgody i cała historia. */
export default function ClientCard({ id, name = "", invite = false, config, trade, now, canManage, onBack, onChanged }: { id: string; /** Znane z listy, żeby nagłówek był od razu. */ name?: string; invite?: boolean; config: BookingConfig; trade: Trade; now: Date; canManage: boolean; onBack: () => void; onChanged: (client: (Partial<ClientOverview> & { id: string }) | null, removedId?: string) => void }) {
  const router = useRouter(), toast = useToast(), [ask, confirmDialog] = useConfirm(), w = trade.words, [card, setCard] = useState<Card | null>(null), [error, setError] = useState(""), [notes, setNotes] = useState(""), [editing, setEditing] = useState(false), [saving, setSaving] = useState(""), [writing, setWriting] = useState(invite), [text, setText] = useState(() => inviteText(config, now));

  useEffect(() => {
    let current = true;
    api<Card>("GET", `/api/clients/${id}`).then(data => { if (current) { setCard(data); setNotes(data.client.notes); } }).catch(caught => { if (current) setError(errorText(caught)); });
    return () => { current = false; };
  }, [id]);

  const client = card?.client, accept = (row: ClientRow) => { setCard(current => current && { ...current, client: row }); setNotes(row.notes); onChanged({ id: row.id, name: row.name, phone: row.phone, email: row.email, reminders_off: row.reminders_off, marketing_consent_at: row.marketing_consent_at }); };
  const patch = async (change: Record<string, unknown>, field: string) => {
    if (!client) return;
    setSaving(field); setError("");
    try { accept((await api<{ client: ClientRow }>("PATCH", `/api/clients/${id}`, clientBody(client, change))).client); } catch (caught) { setError(errorText(caught)); } finally { setSaving(""); }
  };
  const remove = async () => {
    if (!await ask("Usunąć dane tej osoby? Znikną kontakt, notatki i wiadomości. Terminy i kwoty zostaną w statystykach bez nazwiska.")) return;
    setSaving("delete"); setError("");
    try { await api("DELETE", `/api/clients/${id}`); toast({ message: "Dane klienta usunięte.", tone: "ok" }); onChanged(null, id); } catch (caught) { setError(errorText(caught)); setSaving(""); }
  };
  const book = () => { if (!client) return; rememberDraft({ clientId: client.id, clientName: client.name, address: client.address }); router.push("/calendar?nowa=1"); };

  const done = card?.visits.filter(visit => visit.status === "done") || [], missed = card?.visits.filter(visit => visit.status === "no_show").length || 0, sum = done.reduce((total, visit) => total + (visit.priceGr || 0), 0), ahead = card?.visits.filter(visit => ["pending", "booked", "confirmed"].includes(visit.status) && Date.parse(visit.endsAt) > now.getTime()).reverse() || [], past = card?.visits.filter(visit => !ahead.includes(visit)) || [];
  const known = (config.settings?.client_fields || []).filter(field => client?.details[field.key]), row = (visit: Visit) => <VisitRow key={visit.id} visit={{ ...visit, who: visitTitle(visit, config.resources) || resourceName(config.resources, visit.resourceId) || visit.who, title: "" }} config={config} words={w} now={now} showDay onOpen={() => router.push(`/calendar?wizyta=${visit.id}`)} />;
  const title = client?.name || name || "Karta klienta";

  return <article className="ws-pane" aria-label={title}>
    {confirmDialog}
    {editing && client && <ClientForm client={client} config={config} onClose={() => setEditing(false)} onSaved={(_id, _name, saved) => { if (saved) accept(saved); setEditing(false); }} />}
    <PaneHead onBack={onBack} icon={<PersonIcon label={title} size={42} />} title={title} sub={client ? `W kartotece od ${formatDay(dayKey(client.created_at), "date")}` : "Wczytuję kartę"} actions={canManage && client && <>
      <button type="button" className="primary-button" onClick={book}><AppIcon name="calendar-add" size={17} />Umów {w.acc}</button>
      <MoreMenu label="Więcej opcji klienta">
        <button type="button" onClick={() => setEditing(true)}><AppIcon name="edit-2" size={17} />Zmień dane</button>
        <button type="button" className="danger-text" disabled={saving === "delete"} onClick={() => void remove()}><AppIcon name="trash" size={17} />Usuń dane klienta</button>
      </MoreMenu>
    </>} />
    {error && <p className="ws-problem" role="alert">{error}</p>}
    <div className="ws-body">
      {!client ? !error && <Skeleton lines={6} /> : <>
        <div className="cli-top">
          {(client.phone || client.email) && <div className="cal-contact">
            {client.phone && <a className="secondary-button" href={`tel:${client.phone}`}><AppIcon name="call" size={16} /><span>{formatPhone(client.phone)}</span></a>}
            {client.email && <a className="secondary-button" href={`mailto:${client.email}`} title={client.email}><AppIcon name="sms" size={16} /><span>E-mail</span></a>}
            {client.phone && client.marketing_consent_at && canManage && <button type="button" className="secondary-button" aria-expanded={writing} onClick={() => setWriting(value => !value)}><AppIcon name="send-2" size={16} /><span>Zaproś</span></button>}
          </div>}
          {writing && client.phone && client.marketing_consent_at && <div className="cal-composer"><textarea aria-label="Treść zaproszenia" rows={3} maxLength={600} value={text} onChange={event => setText(event.target.value)} /><SendButtons phone={client.phone} text={text} /></div>}
          <dl className="cli-numbers">
            <div><dt>{upper(w.few)}</dt><dd>{done.length}</dd></div><div><dt>Razem</dt><dd>{sum ? money(sum) : "0 zł"}</dd></div><div className={missed ? "is-warn" : ""}><dt>Nieobecności</dt><dd>{missed}</dd></div>
          </dl>
          {(client.email || client.address || known.length > 0) && <dl className="cal-facts">
            {client.email && <><dt>E-mail</dt><dd>{client.email}</dd></>}
            {client.address && <><dt>Adres</dt><dd>{client.address}<a className="text-link" href={routeUrl([client.address])} target="_blank" rel="noopener noreferrer">Trasa</a></dd></>}
            {known.map(field => <span key={field.key} className="cli-pair"><dt>{field.label}</dt><dd>{client.details[field.key]}</dd></span>)}
          </dl>}
        </div>
        {ahead.length > 0 && <section className="ws-block"><h3>Umówione</h3><div className="cli-visits">{ahead.map(row)}</div></section>}
        {(canManage || client.notes) && <section className="ws-block"><h3 id="cli-notes">Notatki</h3>{canManage ? <textarea aria-labelledby="cli-notes" rows={3} maxLength={2000} placeholder="Co warto pamiętać o tej osobie. Bez danych o zdrowiu. Zapisze się samo." value={notes} onChange={event => setNotes(event.target.value)} onBlur={() => { if (notes.trim() !== client.notes) void patch({ notes }, "notes"); }} /> : <p className="cli-text">{client.notes}</p>}</section>}
        <section className="ws-block">
          <header><h3>Historia</h3>{past.length > 0 && <Link className="text-link" href="/calendar">Kalendarz</Link>}</header>
          {past.length ? <div className="cli-visits">{past.map(row)}</div> : <p className="ui-hint">Jeszcze pusto. {upper(w.few)} pojawią się tu same.</p>}
          {card!.visits.length >= 60 && <p className="ui-hint">Pokazujemy 60 ostatnich {pluralPl(60, [w.nom, w.few, w.many])}.</p>}
        </section>
        {canManage && <section className="ws-block"><h3>Wiadomości do klienta</h3>
          <Switch label="Przypominaj o terminach" description="Wiadomość dzień wcześniej, zgodnie z ustawieniami kalendarza." checked={!client.reminders_off} disabled={saving === "reminders"} onChange={value => void patch({ remindersOff: !value }, "reminders")} />
          <Switch label="Zgoda na zaproszenia i prośby o opinię" description={client.marketing_consent_at ? `Zapisana ${formatDay(dayKey(client.marketing_consent_at), "date")}.` : "Włącz, gdy klient się na to zgodził."} checked={Boolean(client.marketing_consent_at)} disabled={saving === "consent"} onChange={value => void patch({ marketing: value }, "consent")} />
        </section>}
      </>}
    </div>
  </article>;
}
