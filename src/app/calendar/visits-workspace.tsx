"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import AppIcon from "@/app/app-icon";
import { useToast } from "@/app/ui";
import { Segmented, Sheet } from "@/app/ui/sheet";
import Tabs from "@/app/ui/tabs";
import { Agenda, VisitRow, WeekStrip } from "@/app/calendar/agenda";
import { api, ApiError, errorText } from "@/app/calendar/api";
import { draftFromQuestion, draftFromVisit, draftPayload, emptyDraft, takeDraft, withAutoPrice, type Draft } from "@/app/calendar/draft";
import type { PatchSettings, SaveConfig } from "@/app/calendar/fields";
import OfferTab from "@/app/calendar/offer-tab";
import OnlineTab from "@/app/calendar/online-tab";
import OnlinePreview from "@/app/calendar/online-preview";
import PhoneTab from "@/app/calendar/phone-tab";
import QuickBar from "@/app/calendar/quick-bar";
import RemindersTab from "@/app/calendar/reminders-tab";
import RoomsBoard from "@/app/calendar/rooms-board";
import SetupWizard from "@/app/calendar/setup-wizard";
import { Arrivals, BookingLink, Deposits, Inbox, SmsReminders } from "@/app/calendar/side-panel";
import TimeBoard, { type MoveTarget } from "@/app/calendar/time-board";
import { useVisits, type VisitsPage } from "@/app/calendar/use-visits";
import { useNow } from "@/app/ui/use-now";
import VisitForm, { type SaveResult } from "@/app/calendar/visit-form";
import VisitSheet from "@/app/calendar/visit-sheet";
import type { BoardColumn, BoardItem } from "@/lib/booking/board";
import { waitsForDeposit } from "@/lib/booking/deposit.mjs";
import { addDays, dayKey, formatDay, formatTime, minutesLabel, weekStart, WEEKDAY_SHORT, weekdayOf } from "@/lib/booking/time.mjs";
import { inboxGroups, resourceName, routeUrl, workResources } from "@/lib/booking/view";
import { pluralPl } from "@/lib/plural-pl.mjs";
import { tradeByKey } from "@/lib/trades/presets.mjs";
import { tidyAddress } from "@/lib/ui/address";
import { sunTimes } from "@/lib/ui/sky.mjs";
import type { BookingConfig, Visit } from "@/lib/booking/types";

/** Rysowanie grafik wczytujemy dopiero po kliknięciu, żeby kalendarz otwierał się szybko. */
const ShareSheet = dynamic(() => import("@/app/calendar/share-sheet"), { ssr: false });
const VIEW_KEY = "asystent-kalendarz-widok";
const TABS = [{ key: "wizyty", label: "Wizyty" }, { key: "uslugi", label: "Usługi i osoby" }, { key: "rezerwacje", label: "Rezerwacje online" }, { key: "przypomnienia", label: "Przypomnienia" }, { key: "telefon", label: "Telefon i Google" }] as const;
type Tab = (typeof TABS)[number]["key"];
type View = "day" | "week" | "list" | "rooms";
const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const startView = (config: BookingConfig): View => config.settings?.mode === "stays" ? "rooms" : window.innerWidth >= 1000 && workResources(config).length < 2 ? "week" : "day";

export default function VisitsWorkspace({ config: initialConfig, page, from, days, today: initialDay, nowIso, canManage, organizationId, tab: initialTab, openId, startNew, startShare, canPost }: {
  config: BookingConfig; page: VisitsPage; from: string; days: number; today: string; nowIso: string; canManage: boolean; organizationId: string; tab: string; openId: string; startNew: boolean; startShare: boolean; canPost: boolean;
}) {
  const toast = useToast(), now = useNow(nowIso), today = dayKey(now), [config, setConfig] = useState(initialConfig), settings = config.settings, trade = tradeByKey(settings?.trade), w = trade.words, stays = settings?.mode === "stays";
  const { visits, inbox, queue, busy, loading, error, ensure, reload, put, drop } = useVisits({ ...page, from, days });
  const [tab, setTab] = useState<Tab>(TABS.find(item => item.key === initialTab)?.key || "wizyty"), [view, setView] = useState<View | null>(null), [day, setDay] = useState(initialDay);
  const [openVisit, setOpenVisit] = useState<Visit | null>(null), [draft, setDraft] = useState<{ draft: Draft; original: Visit | null } | null>(null), [group, setGroup] = useState<BoardItem | null>(null), [pendingMove, setPendingMove] = useState<{ visit: Visit; target: MoveTarget; message: string } | null>(null), [sharing, setSharing] = useState(startShare && Boolean(initialConfig.settings)), handled = useRef<VisitsPage | null>(null);
  const say = useCallback((message: string) => toast({ message, tone: "error" }), [toast]);

  // Widok zapamiętany w tej przeglądarce. Pracujesz solo na dużym ekranie? Zaczynamy od tygodnia.
  useBrowserLayoutEffect(() => {
    const saved = localStorage.getItem(VIEW_KEY) as View | null, allowed: View[] = stays ? ["rooms", "list"] : ["day", "week", "list"];
    setView(saved && allowed.includes(saved) ? saved : startView(config));
    // Tylko przy wejściu i po zmianie trybu: konfiguracja zmienia się też przy zwykłych zapisach.
  }, [stays]);
  const chooseView = (value: View) => { setView(value); localStorage.setItem(VIEW_KEY, value); };

  const span = view === "rooms" ? 28 : view === "list" ? 14 : 7, first = view === "list" ? day : view === "rooms" ? day : weekStart(day);
  useEffect(() => { if (settings) ensure(first, span); }, [first, span, ensure, settings]);

  // Zajęte godziny z Google dociągamy po pokazaniu strony, żeby na nie nie czekać.
  useEffect(() => { if (initialConfig.googleConnected && initialConfig.settings) void reload(); }, [initialConfig, reload]);

  const address = useCallback((values: Record<string, string>) => {
    tidyAddress(url => {
      for (const key of ["zakladka", "wizyta", "nowa", "dzien", "pokaz"]) url.searchParams.delete(key);
      for (const [key, value] of Object.entries(values)) if (value) url.searchParams.set(key, value);
    });
  }, []);
  const chooseTab = (value: Tab) => { setTab(value); address({ zakladka: value === "wizyty" ? "" : value }); };

  const openForm = useCallback((preset: Partial<Draft> = {}, original: Visit | null = null) => {
    setOpenVisit(null); setGroup(null);
    setDraft({ draft: original ? withAutoPrice(draftFromVisit(original), config) : emptyDraft(config, dayKey(new Date()), preset), original });
  }, [config]);

  // Wejście z linku: konkretna wizyta (z e-maila) albo nowa z danymi ze skrzynki lub wyceny.
  // Dolny pasek otwiera te same linki także wtedy, gdy kalendarz już widać: serwer przysyła wtedy nową stronę.
  useEffect(() => {
    if (handled.current === page || !settings) return;
    handled.current = page;
    if (openId) {
      const known = [...page.visits, ...page.inbox].find(visit => visit.id === openId);
      if (known) { setOpenVisit(known); setDay(dayKey(known.startsAt)); }
      else api<{ visit: Visit }>("GET", `/api/visits/${openId}`).then(({ visit }) => { setOpenVisit(visit); setDay(dayKey(visit.startsAt)); }).catch(caught => say(errorText(caught)));
    } else if (startNew && canManage) {
      openForm(draftFromQuestion(takeDraft(), config, dayKey(new Date())));
    }
    if (openId || startNew || startShare) address({ zakladka: tab === "wizyty" ? "" : tab });
  }, [settings, openId, startNew, startShare, canManage, page, config, tab, say, openForm, address]);

  const save = useCallback<SaveConfig>(async body => {
    try {
      const data = await api<{ config: BookingConfig; notice?: string }>("POST", "/api/booking", body);
      setConfig(data.config);
      if (data.notice) toast({ message: data.notice });
      return data.config;
    } catch (caught) { say(errorText(caught)); return null; }
  }, [toast, say]);
  const patch = useCallback<PatchSettings>(async values => {
    const before = config;
    setConfig(current => ({ ...current, settings: current.settings && { ...current.settings, ...values } }));
    if (await save({ action: "settings", settings: values })) return true;
    setConfig(before);
    return false;
  }, [config, save]);

  const saved = useCallback((result: SaveResult) => {
    put(result.visits); setDraft(null);
    const visit = result.visits[0], count = result.visits.length;
    if (!visit) return;
    const notes = [result.edited ? "Zapisane." : count > 1 ? `Zapisane: ${count} ${pluralPl(count, ["termin", "terminy", "terminów"])}.` : visit.kind === "stay" ? `Zapisane: ${[visit.who, `${formatDay(dayKey(visit.startsAt), "short")} – ${formatDay(dayKey(visit.endsAt), "short")}`, resourceName(config.resources, visit.resourceId)].filter(Boolean).join(", ")}.` : `Zapisane: ${formatDay(dayKey(visit.startsAt), "short")}${visit.kind === "visit" ? `, ${formatTime(visit.startsAt)}` : ""}.`, result.skipped ? `Pominięte zajęte: ${result.skipped}.` : "", result.knownName ? `Ten numer jest już w kartotece jako ${result.knownName}.` : "", result.email === "queued" ? "E-mail do klienta wyjdzie za chwilę." : result.email === "failed" ? "E-maila nie udało się przygotować." : ""].filter(Boolean).join(" ");
    // Nowy wpis widać na ekranie? Nie przewijamy kalendarza pod ręką.
    const key = dayKey(visit.startsAt);
    if (view === "day" || key < first || key >= addDays(first, span)) setDay(key);
    // Prośba o zaliczkę bez e-maila: otwieramy kartę, na której czeka gotowy SMS z danymi do wpłaty.
    if (!result.edited && waitsForDeposit(visit) && result.email !== "queued") setOpenVisit(visit);
    toast({ message: notes, ...(result.edited || count > 1 ? {} : { actionLabel: "Cofnij", onAction: () => { void api("DELETE", `/api/visits/${visit.id}`).then(() => drop(visit.id)).catch(caught => say(errorText(caught))); } }) });
  }, [put, drop, toast, say, view, first, span, config.resources]);

  const moveVisit = useCallback(async (visit: Visit, target: MoveTarget, force = false) => {
    const base = draftFromVisit(visit), next: Draft = { ...base, day: target.day, minutes: target.minutes, resourceId: target.resourceId === undefined ? base.resourceId : target.resourceId || "" }, shift = target.minutes - (base.minutes ?? 0);
    setPendingMove(null);
    put([{ ...visit, startsAt: new Date(Date.parse(visit.startsAt) + (Date.parse(target.day) - Date.parse(base.day)) + shift * 60000).toISOString(), endsAt: new Date(Date.parse(visit.endsAt) + (Date.parse(target.day) - Date.parse(base.day)) + shift * 60000).toISOString(), resourceId: target.resourceId === undefined ? visit.resourceId : target.resourceId }]);
    try {
      const result = await api<{ visit: Visit }>("PATCH", `/api/visits/${visit.id}`, { action: "update", visit: draftPayload(next), notify: false, force });
      put([result.visit]);
      const canTell = result.visit.startsAt !== visit.startsAt && result.visit.email && config.mailboxes.length && Date.parse(result.visit.startsAt) > Date.now();
      toast({ message: `${visit.who || visit.title}: ${formatDay(target.day, "short")}, ${minutesLabel(target.minutes)}.`, ...(canTell ? { actionLabel: "Powiadom klienta", onAction: () => { void api("PATCH", `/api/visits/${visit.id}`, { action: "email", type: "moved" }).then(() => toast({ message: "E-mail o nowym terminie wyjdzie za chwilę." })).catch(caught => say(errorText(caught))); } } : { actionLabel: "Cofnij", onAction: () => { void moveVisit(result.visit, { day: base.day, minutes: base.minutes ?? 0, resourceId: visit.resourceId }, true); } }) });
    } catch (caught) {
      put([visit]);
      if (caught instanceof ApiError && caught.data.conflict) setPendingMove({ visit, target, message: caught.message }); else say(errorText(caught));
    }
  }, [config.mailboxes.length, put, say, toast]);

  const staff = useMemo(() => workResources(config), [config]), week = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(weekStart(day), index)), [day]);
  const columns = useMemo<BoardColumn[]>(() => {
    if (view === "week") return week.map(key => ({ key, day: key, title: `${WEEKDAY_SHORT[weekdayOf(key) - 1]} ${+key.slice(8)}` }));
    if (staff.length < 2) return [{ key: day, day, title: staff[0]?.name || formatDay(day) }];
    const loose = visits.some(visit => visit.kind === "visit" && !visit.resourceId && visit.status !== "cancelled" && dayKey(visit.startsAt) === day) || config.services.some(service => service.is_active && service.capacity > 1 && service.fixed_times.some(item => item.weekday === weekdayOf(day)));
    return [...staff.map(item => ({ key: item.id, day, resourceId: item.id, title: item.name })), ...(loose ? [{ key: "none", day, resourceId: null, title: trade.staff.kind === "person" ? "Bez osoby" : "Nieprzypisane" }] : [])];
  }, [view, week, day, staff, visits, config.services, trade.staff.kind]);

  if (!settings) return <div className="ws">
    {canManage ? <SetupWizard config={config} onDone={(next, addFirst) => { setConfig(next); setView(startView(next)); if (addFirst) setDraft({ draft: emptyDraft(next, today), original: null }); }} /> : <div className="ws-card"><div className="cal-empty"><span><AppIcon name="calendar-1" size={22} /></span><strong>Kalendarz nie jest jeszcze ustawiony</strong><p>Właściciel firmy może to zrobić w trzech krokach.</p></div></div>}
  </div>;

  const todays = visits.filter(visit => visit.kind !== "block" && !["cancelled", "no_show"].includes(visit.status) && dayKey(visit.startsAt) === today), next = todays.find(visit => Date.parse(visit.startsAt) > now.getTime());
  const names = (list: Visit[]) => list.length > 2 ? `${list.length} rezerwacje`.replace(/^([5-9]|\d\d+) rezerwacje/, "$1 rezerwacji") : list.map(visit => `${visit.who || visit.title}${visit.arrival && dayKey(visit.startsAt) === today ? ` około ${visit.arrival}` : ""}`).join(" i "), leaving = visits.filter(visit => visit.kind === "stay" && !["cancelled", "no_show"].includes(visit.status) && dayKey(visit.endsAt) === today);
  const summary = stays ? todays.length || leaving.length ? `Dziś ${[todays.length ? `przyjazd: ${names(todays)}` : "", leaving.length ? `wyjazd: ${names(leaving)}` : ""].filter(Boolean).join(", ")}.` : "Dziś nikt nie przyjeżdża ani nie wyjeżdża." : !todays.length ? `Dziś bez ${w.many}.` : `Dziś ${todays.length} ${pluralPl(todays.length, [w.nom, w.few, w.many])}${next ? `, następna o ${formatTime(next.startsAt)}: ${next.who || next.title}.`.replace("następna", w.booked.endsWith("a") ? "następna" : w.booked.endsWith("e") ? "następne" : "następny") : ", wszystko za Tobą."}`;
  const label = view === "day" ? formatDay(day) : view === "week" ? `${+week[0].slice(8)}${week[0].slice(5, 7) === week[6].slice(5, 7) ? "" : ` ${formatDay(week[0], "date").replace(/^\d+\s/, "").replace(/\s\d{4}$/, "")}`} – ${formatDay(week[6], "date").replace(/\s\d{4}$/, "")}` : `od ${formatDay(day, "date").replace(/\s\d{4}$/, "")}`, by = view === "day" ? 1 : view === "week" ? 7 : 14;
  const route = view === "day" && !stays ? routeUrl(visits.filter(visit => visit.kind === "visit" && visit.address && dayKey(visit.startsAt) === day && ["pending", "booked", "confirmed"].includes(visit.status)).map(visit => visit.address)) : "", outdoors = ["fotograf", "ogrody", "remonty"].includes(trade.key);
  const { check, deposits, urgent } = inboxGroups(inbox, now), panel = { config, words: w, now, canManage, onChanged: (visit: Visit) => put([visit]), onOpen: setOpenVisit, onError: say };

  return <div className="ws">
    <div className="ws-bar">
    <Tabs label="Części kalendarza" value={tab} onChange={chooseTab} tabs={TABS.map(item => ({ key: item.key, label: item.key === "wizyty" ? w.few.replace(/^./, letter => letter.toUpperCase()) : item.key !== "uslugi" ? item.label : stays ? "Pokoje i domki" : `Usługi i ${trade.staff.many.toLowerCase()}`, count: item.key === "wizyty" && tab !== "wizyty" ? urgent : 0, tone: "call" as const }))} />
      {canManage && <div className="ws-tools"><button type="button" className="ws-tool" aria-label="Pokaż wolne terminy" onClick={() => setSharing(true)}><AppIcon name="share" size={17} /><span>Wolne terminy</span></button><button type="button" data-guide="visit-new" className="primary-button" onClick={() => openForm({ day: tab === "wizyty" && day >= today ? day : today })}><AppIcon name="add" size={18} /><span>{w.fresh}</span></button></div>}
    </div>

    {tab === "wizyty" && <div className="ws-split is-side">
        <div className="ws-main">
          <div className="cal-toolbar">
            <div className="cal-nav"><button type="button" aria-label="Wcześniej" onClick={() => setDay(addDays(day, -by))}><AppIcon name="arrow-left-01" size={18} /></button><button type="button" className="cal-today" disabled={day === today} onClick={() => setDay(today)}>Dziś</button><button type="button" aria-label="Później" onClick={() => setDay(addDays(day, by))}><AppIcon name="arrow-right-01" size={18} /></button></div>
            <label className="cal-date"><strong>{label}</strong><small>{summary}</small><input type="date" aria-label="Wybierz dzień" value={day} onChange={event => event.target.value && setDay(event.target.value)} onClick={event => { try { event.currentTarget.showPicker(); } catch { /* przeglądarka bez showPicker */ } }} /></label>
            {outdoors && view === "day" && <span className="cal-sunset"><AppIcon name="sun" size={15} />zachód {minutesLabel(sunTimes(day).sunset)}</span>}
            {route && <a className="text-link" href={route} target="_blank" rel="noopener noreferrer"><AppIcon name="routing-2" size={15} />Trasa dnia</a>}
            {loading && <span className="ui-spinner" role="status" aria-label="Wczytuję" />}
            {view && <Segmented label="Widok" value={view} options={stays ? [{ value: "rooms", label: "Grafik" }, { value: "list", label: "Lista" }] : [{ value: "day", label: "Dzień" }, { value: "week", label: "Tydzień" }, { value: "list", label: "Lista" }]} onChange={chooseView} />}
          </div>
          {canManage && <QuickBar config={config} trade={trade} today={today} onSaved={saved} onForm={value => setDraft({ draft: value, original: null })} onError={say} />}
          {error && <p className="ws-problem" role="alert">{error} <button type="button" className="text-button" onClick={() => void reload()}>Spróbuj ponownie</button></p>}
          {!view ? <div className="cal-skeleton" aria-hidden="true" /> : <>
            {(view === "day" || view === "list") && !stays && <WeekStrip days={week} selected={day} today={today} visits={visits} config={config} words={w} onSelect={setDay} />}
            <div key={view === "list" ? day : view} className="cal-scroll">{view === "rooms" ? <RoomsBoard from={day} days={28} visits={visits} config={config} words={w} now={now} canManage={canManage} onOpen={setOpenVisit} onSlot={target => openForm({ day: target.day, endDay: addDays(target.day, Math.max(1, settings.min_nights)), resourceId: target.resourceId || "auto" })} />
              : view === "list" ? <Agenda from={day} days={14} visits={visits} config={config} words={w} now={now} onOpen={setOpenVisit} onAdd={canManage ? () => openForm({ day }) : null} />
              : <TimeBoard key={view} columns={columns} visits={visits} busy={busy} config={config} words={w} now={now} canManage={canManage} compact={view === "week"} showSun={outdoors} onOpen={setOpenVisit} onGroup={setGroup} onSlot={target => openForm({ day: target.day, minutes: target.minutes, ...(target.resourceId ? { resourceId: target.resourceId } : {}) })} onMove={(visit, target) => void moveVisit(visit, target)} onDay={view === "week" ? key => { setDay(key); chooseView("day"); } : undefined} />}</div>
          </>}
        </div>
        <aside className="ws-side">
          <Inbox {...panel} inbox={check} queue={queue} />
          <Arrivals {...panel} visits={visits} />
          <Deposits {...panel} deposits={deposits} />
          <SmsReminders {...panel} visits={visits} />
          <BookingLink config={config} canManage={canManage} onSetup={() => chooseTab("rezerwacje")} onShare={() => setSharing(true)} />
        </aside>
    </div>}
    {tab === "uslugi" && <OfferTab config={config} trade={trade} canManage={canManage} save={save} patch={patch} />}
    {tab === "rezerwacje" && <div className="ws-split is-side is-half cal-online"><OnlineTab config={config} trade={trade} canManage={canManage} save={save} patch={patch} /><OnlinePreview config={config} nowIso={now.toISOString()} /></div>}
    {tab === "przypomnienia" && <RemindersTab config={config} trade={trade} now={now} canManage={canManage} patch={patch} />}
    {tab === "telefon" && <PhoneTab config={config} words={w} canManage={canManage} organizationId={organizationId} save={save} />}

    {openVisit && <VisitSheet key={openVisit.id} queue={queue} visit={visits.find(visit => visit.id === openVisit.id) || openVisit} config={config} trade={trade} now={now} canManage={canManage} onClose={() => setOpenVisit(null)} onEdit={() => openForm({}, visits.find(visit => visit.id === openVisit.id) || openVisit)}
      onRepeat={() => { const visit = openVisit, service = config.services.find(item => item.id === visit.serviceId), base = draftFromVisit(visit), planned = addDays(dayKey(visit.startsAt), service?.recall_days || 7); openForm({ ...base, id: null, note: "", caseId: null, arrival: null, day: planned > today ? planned : today, ...(stays ? { endDay: addDays(planned > today ? planned : today, Math.max(1, settings.min_nights)), priceGr: null } : {}), resourceId: visit.resourceId || "auto" }); }}
      onChanged={visit => { put([visit]); setOpenVisit(visit); }} onDeleted={id => { drop(id); setOpenVisit(null); toast({ message: "Usunięte." }); }} onOpen={setOpenVisit} onSeriesChanged={() => void reload()} />}
    {draft && <VisitForm key={`${draft.original?.id || "new"}-${draft.draft.day}-${draft.draft.minutes}`} draft={draft.draft} original={draft.original} config={config} trade={trade} today={today} onClose={() => setDraft(null)} onSaved={saved} />}
    {group?.group && <Sheet open title={group.group.service.name} description={`${minutesLabel(group.from)}, zapisanych ${group.group.taken} z ${group.group.service.capacity}`} onClose={() => setGroup(null)} footer={canManage && group.group.taken < group.group.service.capacity ? <button type="button" className="primary-button" onClick={() => openForm({ day: groupDay(group, day), minutes: group.from, serviceId: group.group!.service.id, durationMin: group.group!.service.duration_min, priceGr: group.group!.service.price_gr, resourceId: group.group!.visits[0]?.resourceId || "auto" })}>Zapisz osobę</button> : undefined}>
      {group.group.visits.length ? group.group.visits.map(visit => <VisitRow key={visit.id} visit={{ ...visit, title: visit.people && visit.people > 1 ? `${visit.people} os.` : resourceName(config.resources, visit.resourceId) }} config={config} words={w} now={now} onOpen={value => { setGroup(null); setOpenVisit(visits.find(item => item.id === value.id) || value); }} />) : <p className="ui-hint">Nikt się jeszcze nie zapisał.</p>}
    </Sheet>}
    {sharing && <ShareSheet config={config} today={today} organizationId={organizationId} canPost={canPost} onClose={() => setSharing(false)} />}
    {pendingMove && <Sheet open title="Ten termin koliduje" onClose={() => setPendingMove(null)} footer={<><button type="button" className="primary-button" onClick={() => void moveVisit(pendingMove.visit, pendingMove.target, true)}>Przenieś mimo to</button><button type="button" className="secondary-button" onClick={() => setPendingMove(null)}>Zostaw jak było</button></>}><p>{pendingMove.message}</p></Sheet>}
  </div>;
}
/** Dzień zajęć grupowych: z pierwszego zapisu, a gdy nikogo nie ma — z klucza kolumny. */
const groupDay = (item: BoardItem, fallback: string) => item.group?.visits[0] ? dayKey(item.group.visits[0].startsAt) : item.key.includes("|") ? dayKey(item.key.split("|")[1]) : fallback;
