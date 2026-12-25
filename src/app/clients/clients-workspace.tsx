"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import { api, errorText } from "@/app/calendar/api";
import { useNow } from "@/app/ui/use-now";
import ClientCard from "@/app/clients/client-card";
import ClientForm from "@/app/clients/client-form";
import ImportSheet from "@/app/clients/import-sheet";
import { useToast } from "@/app/ui";
import Drawer from "@/app/ui/drawer";
import Tabs from "@/app/ui/tabs";
import { PersonIcon } from "@/app/ui/workspace";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { money } from "@/lib/booking/messages.mjs";
import { dayKey, formatDay, relativeDay } from "@/lib/booking/time.mjs";
import type { ClientsPage, ClientsView } from "@/lib/booking/clients";
import type { BookingConfig, ClientOverview } from "@/lib/booking/types";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { tradeByKey } from "@/lib/trades/presets.mjs";
import { tidyAddress } from "@/lib/ui/address";

const people = (count: number) => `${count} ${pluralPl(count, ["osoba", "osoby", "osób"])}`;
/** Litery na liście pomagają dopiero w dłuższej kartotece. */
const LETTERS_FROM = 20;
const letterOf = (name: string) => { const letter = name.trim().normalize("NFD").replace(/\p{M}/gu, "").replace(/ł/gi, "L").charAt(0).toUpperCase(); return /\p{L}/u.test(letter) ? letter : "#"; };

const upper = (text: string) => text.replace(/^./, letter => letter.toUpperCase());

/** Kartoteka na całą szerokość: litery z boku jak w pudełku z fiszkami, a karta osoby wysuwa się po kliknięciu. */
export default function ClientsWorkspace({ config, first, counts: startCounts, nowIso, canManage, openId }: { config: BookingConfig; first: ClientsPage | null; counts: { all: number; away: number }; nowIso: string; canManage: boolean; openId: string }) {
  const toast = useToast(), now = useNow(nowIso), today = dayKey(now), trade = tradeByKey(config.settings?.trade), w = trade.words;
  const [list, setList] = useState<ClientsPage>(first || { clients: [], total: 0, more: false }), [counts, setCounts] = useState(startCounts), [text, setText] = useState(""), [view, setView] = useState<ClientsView>("all"), [loading, setLoading] = useState(false), [error, setError] = useState(first ? "" : "Nie udało się wczytać klientów. Odśwież stronę.");
  const [open, setOpen] = useState<string>(openId), [adding, setAdding] = useState(false), [importing, setImporting] = useState(false), page = useRef(0), ticket = useRef(0), skip = useRef(Boolean(first));

  const load = useCallback(async (next: number) => {
    const mine = ++ticket.current;
    setLoading(true);
    try {
      const data = await api<ClientsPage>("POST", "/api/clients", { action: "search", q: text, view, page: next });
      if (mine !== ticket.current) return;
      page.current = next; setError(""); setList(current => next ? { ...data, clients: [...current.clients, ...data.clients.filter(item => !current.clients.some(known => known.id === item.id))] } : data);
      if (!text.trim() && view !== "new") setCounts(current => ({ ...current, [view]: data.total }));
    } catch (caught) { if (mine === ticket.current) setError(errorText(caught)); }
    finally { if (mine === ticket.current) setLoading(false); }
  }, [text, view]);

  useEffect(() => {
    if (skip.current) { skip.current = false; return; }
    const timer = setTimeout(() => void load(0), text ? 220 : 0);
    return () => clearTimeout(timer);
  }, [load, text]);
  useEffect(() => { if (openId) tidyAddress(url => { url.search = ""; }); }, [openId]);

  const changed = (client: (Partial<ClientOverview> & { id: string }) | null, removedId = "") => {
    if (removedId) { setOpen(""); setList(current => ({ ...current, total: Math.max(0, current.total - 1), clients: current.clients.filter(item => item.id !== removedId) })); setCounts(current => ({ ...current, all: Math.max(0, current.all - 1) })); return; }
    if (client) setList(current => ({ ...current, clients: current.clients.map(item => item.id === client.id ? { ...item, ...client } : item) }));
  };
  const nobody = !counts.all && !text && view === "all" && !list.clients.length;

  const groups: Array<{ letter: string; clients: ClientOverview[] }> = [], letters = view === "all" && !text && list.total >= LETTERS_FROM;
  for (const client of list.clients) {
    const letter = letters ? letterOf(client.name) : "", last = groups.at(-1);
    if (last && last.letter === letter) last.clients.push(client); else groups.push({ letter, clients: [client] });
  }
  const day = (value: string) => { const key = dayKey(value), near = relativeDay(key, today); return ["dziś", "jutro", "wczoraj"].includes(near) ? near : formatDay(key, "date"); };
  const about = (client: ClientOverview) => view === "away" && canManage ? client.marketing_consent_at && client.phone ? <span className="ws-state is-ready">Możesz zaprosić</span> : <span className="ws-state">Bez zgody</span>
    : client.next_at ? <span className="ws-state is-ready">{day(client.next_at)}</span> : <span className="ws-state">bez terminu</span>;

  return <div className="ws">
    <h1 className="sr-only">Klienci</h1>
    {!nobody && <div className="ws-bar">
      <Tabs<ClientsView> label="Których klientów pokazać" value={view} onChange={setView} tabs={[{ key: "all", label: "Wszyscy", count: counts.all }, { key: "away", label: "Dawno nie byli", count: counts.away }, { key: "new", label: "Nowi" }]} />
      {canManage && <div className="ws-tools">
        {counts.all > 0 && <a className="ws-tool" href="/api/clients/export" download aria-label="Pobierz całą listę do Excela" title="Pobierz całą listę do Excela"><AppIcon name="document-download" size={18} /><span>Excel</span></a>}
        <button type="button" className="ws-tool" aria-label="Wczytaj listę klientów" onClick={() => setImporting(true)}><AppIcon name="profile-add" size={18} /><span>Wczytaj listę</span></button>
        <button type="button" className="primary-button" onClick={() => setAdding(true)}><AppIcon name="add" size={18} />Dodaj klienta</button>
      </div>}
    </div>}
    {view === "away" && list.clients.length > 0 && <div className="ws-note"><p>Ostatnio ponad 60 dni temu, bez kolejnego terminu. Zaprosisz osoby, które się na to zgodziły. Zgodę zbiera strona rezerwacji, możesz ją też zaznaczyć w karcie.</p></div>}

    {nobody ? <div className="ws-card"><div className="ws-empty">
      <strong>Kartoteka wypełni się sama</strong>
      <p>Trafi tu każdy, kto umówi {w.acc}. Masz już listę klientów? Wczytaj ją z telefonu albo z Excela.</p>
      {canManage && <div className="ws-choice"><button type="button" className="primary-button" onClick={() => setImporting(true)}>Wczytaj listę</button><button type="button" className="secondary-button" onClick={() => setAdding(true)}>Dodaj klienta</button></div>}
    </div></div> : <section className="ws-card dir" aria-label="Lista klientów" aria-busy={loading}>
      <div className="dir-head"><input className="ws-search" type="search" aria-label="Szukaj klienta" placeholder="Imię, telefon albo e-mail" value={text} maxLength={80} autoComplete="off" onChange={event => setText(event.target.value)} /></div>
      {error && <p className="ws-problem" role="alert">{error}</p>}
      {list.clients.length > 0 && <div className={`dir-cols${letters ? " has-letters" : ""}`} aria-hidden="true"><span>Klient</span><span>Ostatnio</span><span>{view === "away" ? "Zaproszenie" : "Następny termin"}</span><span>{upper(w.few)}</span><span>Razem</span></div>}
      {groups.map((group, index) => <div key={`${group.letter}${index}`} className={`dir-group${group.letter ? " has-letter" : ""}`}>
        {group.letter && <h3>{group.letter}</h3>}
        <div>{group.clients.map(client => <button key={client.id} type="button" className="dir-row" aria-haspopup="dialog" onClick={() => setOpen(client.id)}>
          <PersonIcon label={client.name} size={38} />
          <span className="dir-who"><strong>{client.name}</strong><span>{[client.phone && formatPhone(client.phone), client.email].filter(Boolean).join(", ") || "bez telefonu i e-maila"}</span></span>
          <span className="dir-last">{client.last_at ? <time dateTime={client.last_at}>{day(client.last_at)}</time> : "jeszcze nie"}{client.no_shows > 0 && <small>{client.no_shows} {pluralPl(client.no_shows, ["nieobecność", "nieobecności", "nieobecności"])}</small>}</span>
          <span className="dir-next">{about(client)}</span>
          <span className="dir-count">{client.visits_count || 0}</span>
          <span className="dir-sum">{client.revenue_gr > 0 ? money(client.revenue_gr) : ""}</span>
        </button>)}</div>
      </div>)}
      {!list.clients.length && !loading && !error && <div className="ws-empty"><strong>{text ? "Nikogo nie znaleźliśmy" : view === "away" ? "Wszyscy byli niedawno" : "Brak nowych osób"}</strong><p>{text ? "Spróbuj samego nazwiska albo ostatnich cyfr telefonu." : view === "away" ? "Tu pojawią się osoby, które nie były od ponad 60 dni i nie mają umówionego terminu." : "Tu zobaczysz osoby dodane w ostatnich 30 dniach."}</p></div>}
      {list.more && <button type="button" className="ws-older" disabled={loading} onClick={() => void load(page.current + 1)}>{loading ? "Wczytuję…" : `Pokaż więcej (${list.total - list.clients.length})`}</button>}
    </section>}

    {open && <Drawer key={open} label="Karta klienta" onClose={() => setOpen("")}>
      <ClientCard id={open} name={list.clients.find(client => client.id === open)?.name} invite={view === "away"} config={config} trade={trade} now={now} canManage={canManage} onBack={() => setOpen("")} onChanged={changed} />
    </Drawer>}

    {adding && <ClientForm config={config} onClose={() => setAdding(false)} onOpen={id => { setAdding(false); setOpen(id); }} onSaved={(id, name) => { setAdding(false); setCounts(current => ({ ...current, all: current.all + 1 })); void load(0); toast({ message: `${name}: zapisane w kartotece.`, tone: "ok", actionLabel: "Otwórz", onAction: () => setOpen(id) }); }} />}
    {importing && <ImportSheet onClose={() => setImporting(false)} onDone={(added, skipped) => { setImporting(false); setView("all"); setText(""); setCounts(current => ({ ...current, all: current.all + added })); void load(0); toast({ message: added ? `Dodano: ${people(added)}.${skipped ? ` Pominięto ${skipped}, bo już są w kartotece.` : ""}` : "Wszystkie te osoby są już w kartotece.", tone: "ok" }); }} />}
  </div>;
}
