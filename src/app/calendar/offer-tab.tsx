"use client";

import { useEffect, useRef, useState } from "react";
import AppIcon from "@/app/app-icon";
import { MoneyInput, Section, Stepper, Switch, useToast } from "@/app/ui";
import { Segmented, Sheet } from "@/app/ui/sheet";
import { api, errorText } from "@/app/calendar/api";
import { DepositChoice } from "@/app/calendar/deposit-section";
import { FeatureField, PhotoField, ROOM_FEATURES, SERVICE_FEATURES } from "@/app/calendar/offer-extras";
import RoomUnits, { firstUnits, plainName, sameUnits, unitsError, unitsOf, type Unit } from "@/app/calendar/room-units";
import type { DraftPhoto } from "@/app/calendar/photo-files";
import { Choice, HoursEditor, hoursPayload, TonePicker, type PatchSettings, type SaveConfig } from "@/app/calendar/fields";
import { depositWords } from "@/lib/booking/deposit.mjs";
import { money } from "@/lib/booking/messages.mjs";
import { MAX_PHOTOS, photoHref } from "@/lib/booking/photos.mjs";
import { numbersText, roomCards, roomTag } from "@/lib/booking/rooms.mjs";
import { rememberedFeatures } from "@/lib/booking/showcase.mjs";
import { defaultHours, longestDay, type HoursRow } from "@/lib/booking/slots.mjs";
import { durationLabel, minutesInput, parseTime, WEEKDAY_NAMES } from "@/lib/booking/time.mjs";
import type { BookingConfig, BookingResource, BookingService, BookingSettings } from "@/lib/booking/types";
import { recallLabel, type Trade } from "@/lib/trades/presets.mjs";

const DURATIONS = [5, 10, 15, 20, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360, 420, 480, 600, 720, 1440];
/** Zwykłe odstępy, a do nich ten, który usługa ma już ustawiony. */
const recallChoices = (current: number | null) => [{ value: 0, label: "Nie zapraszaj" }, ...[...new Set([14, 21, 28, 42, 56, 90, 180, 365, ...(current ? [current] : [])])].sort((left, right) => left - right).map(value => ({ value, label: recallLabel(value).replace(/^p/, "P") }))];
const PLACES = { onsite: "u Ciebie", client: "u klienta", remote: "zdalnie" } as const;
type ServiceDraft = Omit<BookingService, "id" | "position" | "photos"> & { id: string | null; photos: DraftPhoto[] };
type ResourceDraft = Omit<BookingResource, "id" | "position" | "photos"> & { id: string | null; photos: DraftPhoto[] };

const newService = (config: BookingConfig): ServiceDraft => ({ id: null, name: "", description: "", prep_note: "", duration_min: 60, price_gr: null, price_from: false, capacity: 1, place: "onsite", resource_ids: [], recall_days: null, fixed_times: [], online: true, tone: config.services.length % 8, is_active: true, deposit_gr: null, features: [], photos: [] });
const newResource = (config: BookingConfig, trade: Trade): ResourceDraft => ({ id: null, kind: trade.staff.kind, name: "", description: "", tone: config.resources.length % 8, capacity: trade.staff.kind === "room" || trade.key === "gastronomia" ? 2 : 1, price_gr: null, hours: null, online: true, is_active: true, deposit_gr: null, features: [], photos: [], room_number: "", room_note: "", pick_room: true, twin_of: null });
/** Zaliczka inna niż w całej ofercie. */
const ownDeposit = (settings: BookingSettings, gr: number | null) => { const w = depositWords(settings.deposit_kind); return settings.deposit_mode === "none" || gr === null ? "" : gr ? `${w.nom} ${money(gr)}` : settings.deposit_mode === "chosen" ? "" : `bez ${w.gen}`; };

export default function OfferTab({ config, trade, canManage, save, patch }: { config: BookingConfig; trade: Trade; canManage: boolean; save: SaveConfig; patch: PatchSettings }) {
  const settings = config.settings!, stays = settings.mode === "stays";
  const [service, setService] = useState<ServiceDraft | null>(null), [resource, setResource] = useState<ResourceDraft | null>(null), [hours, setHours] = useState<HoursRow[] | null>(null), [saving, setSaving] = useState(false);
  const [pause, setPause] = useState({ from: settings.break_start?.slice(0, 5) || "", to: settings.break_end?.slice(0, 5) || "" });
  const saveHours = async () => { setSaving(true); if (await save({ action: "hours", hours: hoursPayload(hours!) })) setHours(null); setSaving(false); };
  const savePause = (next: { from: string; to: string }) => { setPause(next); if (Boolean(next.from) === Boolean(next.to) && (!next.from || (parseTime(next.from) ?? 0) < (parseTime(next.to) ?? 0))) void patch({ break_start: next.from || null, break_end: next.to || null }); };
  /** Takie same pokoje to jedna pozycja oferty. */
  const cards = roomCards(config.resources);
  const move = (kind: "service" | "resource", ids: string[], index: number, by: number) => { const next = [...ids]; [next[index], next[index + by]] = [next[index + by], next[index]]; void save({ action: "order", kind, ids: next }); };

  return <div className="ws-card"><div className="ws-columns cal-settings"><div className="ws-column">
    {!stays && <Section title="Usługi" description="Czas trwania pilnuje kalendarza, cena trafia do potwierdzeń i na stronę rezerwacji.">
      <ul className="cal-offer">{config.services.map((item, index) => <li key={item.id} className={item.is_active ? "" : "is-off"}>
        <button type="button" className="cal-offer-main" disabled={!canManage} onClick={() => setService(item)}><i style={{ background: `var(--tone-${item.tone})` }} /><Cover item={item} /><span><strong>{item.name}</strong><small>{[durationLabel(item.duration_min), item.price_gr !== null ? `${item.price_from ? "od " : ""}${money(item.price_gr)}` : "bez ceny", ownDeposit(settings, item.deposit_gr), item.capacity > 1 ? `grupa do ${item.capacity} os.` : "", item.place !== "onsite" ? PLACES[item.place] : "", !item.is_active ? "wyłączona" : !item.online ? "tylko w kalendarzu" : ""].filter(Boolean).join(", ")}</small></span></button>
        {canManage && config.services.length > 1 && <Order index={index} count={config.services.length} name={item.name} onMove={by => move("service", config.services.map(other => other.id), index, by)} />}
      </li>)}</ul>
      {!config.services.length ? <p className="ui-hint">Nie masz jeszcze usług. Dodaj pierwszą, a kalendarz sam policzy wolne terminy.</p>
        : canManage && config.services.every(item => !item.photos.length) && <p className="ui-hint">Kliknij usługę, żeby dodać zdjęcia i opis. Klient zobaczy je, zanim wybierze termin.</p>}
      {canManage && <button type="button" data-guide="offer-new" className="secondary-button" onClick={() => setService(newService(config))}><AppIcon name="add" size={16} /><span>Dodaj usługę</span></button>}
    </Section>}

    <Section title={trade.staff.many} description={trade.staff.hint}>
      <ul className="cal-offer">{cards.map((item, index) => <li key={item.id} className={item.is_active ? "" : "is-off"}>
        <button type="button" className="cal-offer-main" disabled={!canManage} onClick={() => setResource(config.resources.find(other => other.id === item.id) || null)}><i style={{ background: `var(--tone-${item.tone})` }} /><Cover item={item} /><span><strong>{item.name}</strong><small>{[item.rooms.length > 1 ? `${item.rooms.length} takie same, ${numbersText(item.rooms)}`.replace(/^([5-9]|\d\d+) takie same/, "$1 takich samych") : numbersText(item.rooms), item.kind === "room" || item.capacity > 1 ? `do ${item.capacity} os.` : "", item.price_gr !== null ? `${money(item.price_gr)} za noc` : "", item.kind === "room" ? ownDeposit(settings, item.deposit_gr) : "", item.kind !== "room" ? item.hours ? "własne godziny" : "godziny firmy" : "", !item.is_active ? "wyłączone" : !item.online ? "niewidoczne w rezerwacjach" : ""].filter(Boolean).join(", ")}</small></span></button>
        {canManage && cards.length > 1 && <Order index={index} count={cards.length} name={item.name} onMove={by => move("resource", cards.map(other => other.id), index, by)} />}
      </li>)}</ul>
      {stays && canManage && cards.some(item => !item.photos.length) && <p className="ui-hint">Kliknij pokój, żeby dodać zdjęcia, opis i udogodnienia. Gość zobaczy je, zanim wybierze termin.</p>}
      {canManage && <button type="button" data-guide="offer-new" className="secondary-button" onClick={() => setResource(newResource(config, trade))}><AppIcon name="add" size={16} /><span>Dodaj {trade.staff.acc}</span></button>}
    </Section>
    </div><div className="ws-column">
    {!stays && <Section title="Godziny pracy" description="Te same godziny czyta asystent, gdy klient pyta, kiedy jest otwarte.">
      <fieldset disabled={!canManage} className="cal-plain"><HoursEditor value={hours || defaultHours(config.hours)} onChange={setHours} /></fieldset>
      {hours && <div className="cal-send"><button type="button" className="primary-button" disabled={saving} onClick={() => void saveHours()}>{saving ? "Zapisuję…" : "Zapisz godziny"}</button><button type="button" className="text-button" onClick={() => setHours(null)}>Cofnij zmiany</button></div>}
    </Section>}

    <Section title={stays ? "Doba i zasady" : "Przerwy i odstępy"}>
      <fieldset disabled={!canManage} className="cal-plain cal-grid-2">
        {stays ? <>
          <label className="ui-field"><span className="ui-label">Zameldowanie od</span><input type="time" step={900} value={settings.checkin_time.slice(0, 5)} onChange={event => event.target.value && void patch({ checkin_time: event.target.value })} /></label>
          <label className="ui-field"><span className="ui-label">Wymeldowanie do</span><input type="time" step={900} value={settings.checkout_time.slice(0, 5)} onChange={event => event.target.value && void patch({ checkout_time: event.target.value })} /></label>
          <Stepper label="Najkrótszy pobyt" unit="nocy" value={settings.min_nights} min={1} max={60} onChange={min_nights => void patch({ min_nights })} />
        </> : <>
          <label className="ui-field"><span className="ui-label">Przerwa od</span><input type="time" step={300} value={pause.from} onChange={event => savePause({ ...pause, from: event.target.value })} /></label>
          <label className="ui-field"><span className="ui-label">Przerwa do</span><input type="time" step={300} value={pause.to} onChange={event => savePause({ ...pause, to: event.target.value })} /></label>
          <Choice label="Przerwa między klientami" hint="Na sprzątnięcie albo dojazd." value={settings.buffer_min} options={[0, 5, 10, 15, 20, 30, 45, 60, 90, 120].map(value => ({ value, label: value ? durationLabel(value) : "Bez odstępu" }))} onChange={buffer_min => void patch({ buffer_min })} />
          <Choice label="Terminy co" hint="Jak gęsto proponować godziny." value={settings.slot_step_min} options={[5, 10, 15, 20, 30, 60].map(value => ({ value, label: durationLabel(value) }))} onChange={slot_step_min => void patch({ slot_step_min })} />
        </>}
      </fieldset>
      {!stays && <Switch label="Wolne w święta" description="Kalendarz zna polskie święta, także Wigilię." checked={settings.closed_on_holidays} disabled={!canManage} onChange={closed_on_holidays => void patch({ closed_on_holidays })} />}
    </Section>
    </div></div>

    {service && <ServiceSheet draft={service} config={config} trade={trade} onClose={() => setService(null)} save={save} />}
    {resource && <ResourceSheet draft={resource} config={config} trade={trade} onClose={() => setResource(null)} save={save} />}
  </div>;
}

function Order({ index, count, name, onMove }: { index: number; count: number; name: string; onMove: (by: number) => void }) {
  return <span className="cal-order"><button type="button" disabled={!index} aria-label={`${name}: wyżej`} onClick={() => onMove(-1)}><AppIcon name="arrow-up-01" size={14} /></button><button type="button" disabled={index === count - 1} aria-label={`${name}: niżej`} onClick={() => onMove(1)}><AppIcon name="arrow-down-01" size={14} /></button></span>;
}

/** Główne zdjęcie na liście. */
function Cover({ item }: { item: BookingService | BookingResource }) {
  // eslint-disable-next-line @next/next/no-img-element -- mała miniatura podawana przez aplikację
  return item.photos[0] ? <img src={photoHref(item.photos[0].id, true)} alt="" width={44} height={44} loading="lazy" /> : null;
}

function useDraft<T extends { id: string | null; photos: DraftPhoto[] }>(initial: T, kind: "service" | "resource", words: Trade["words"], save: SaveConfig, onClose: () => void, { check, finish, removal }: { /** Czy można zapisać; pokazuje błąd przy swoim polu. */ check?: () => boolean; /** Ostatni krok zapisu, po pozycji i zdjęciach. */ finish?: (id: string, draft: T) => Promise<boolean>; removal?: string } = {}) {
  const [draft, setDraft] = useState(initial), [dirty, setDirty] = useState(false), [saving, setSaving] = useState(""), [removing, setRemoving] = useState(false), [preparing, setPreparing] = useState(false), toast = useToast(), newId = useRef(""), open = useRef(true);
  useEffect(() => { open.current = true; return () => { open.current = false; }; }, []);
  const change = (values: Partial<T>) => { setDraft(current => ({ ...current, ...values })); setDirty(true); setRemoving(false); };
  /** Zdjęcia idą po jednym, już do zapisanej pozycji. Przy błędzie zostają te wysłane, a „Zapisz” wysyła resztę. */
  const storePhotos = async (item: string) => {
    const { photos } = draft, waiting = photos.filter(photo => photo.files), gone = initial.photos.filter(photo => !photos.some(other => other.id === photo.id)).map(photo => photo.id);
    if (!waiting.length && !gone.length && photos.every((photo, index) => photo.id === initial.photos[index]?.id)) return true;
    let problem = "";
    for (const [index, photo] of waiting.entries()) {
      setSaving(waiting.length > 1 ? `Wysyłam zdjęcie ${index + 1} z ${waiting.length}…` : "Wysyłam zdjęcie…");
      const form = new FormData();
      for (const [name, value] of Object.entries({ kind, item, id: photo.id })) form.set(name, value);
      form.set("large", photo.files!.large, "large.jpg"); form.set("small", photo.files!.small, "small.jpg");
      try { await api("POST", "/api/booking/photos", form); } catch (caught) { problem = errorText(caught, "Nie udało się wysłać zdjęcia. Spróbuj ponownie."); break; }
      setDraft(current => ({ ...current, photos: current.photos.map(other => other.id === photo.id ? { ...other, files: undefined } : other) }));
    }
    const done = await save({ action: "photos", kind, id: item, order: photos.map(photo => photo.id), remove: gone });
    if (problem) toast({ message: problem, tone: "error" });
    return Boolean(done) && !problem;
  };
  const store = async () => {
    if (saving || preparing || (check && !check())) return;
    setSaving("Zapisuję…");
    const { id } = draft, target = id || (newId.current ||= crypto.randomUUID());
    const stored = await save({ action: kind, id, newId: target, item: { ...draft, id: undefined, photos: undefined } });
    if (stored && !id) setDraft(current => ({ ...current, id: target }));
    const photosDone = stored && await storePhotos(target);
    if (photosDone && finish) setSaving("Zapisuję numery…");
    const done = photosDone && (!finish || await finish(target, draft));
    setSaving("");
    if (done && open.current) onClose();
  };
  /** Na telefonie „Zapisz” nie zabiera fokusu z pola, a część pól zatwierdza wpis dopiero po wyjściu. Wychodzimy więc z pola i zapisujemy to, co już widać. */
  const latest = useRef(store);
  latest.current = store;
  const submit = () => { const field = document.activeElement; if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) field.blur(); setTimeout(() => void latest.current(), 0); };
  const remove = async () => { setSaving("Usuwam…"); const done = await save({ action: "remove", kind, id: draft.id }); setSaving(""); if (done && open.current) onClose(); };
  const footer = removing ? <div className="cal-clash"><p>{kind === "service" ? `Usunąć tę usługę? Zapisane ${words.few} zostaną w kalendarzu.` : removal || `Usunąć? Zapisane ${words.few} zostaną, ale bez przypisania.`}</p><div><button type="button" className="danger-button" disabled={Boolean(saving)} onClick={() => void remove()}>Usuń</button><button type="button" className="secondary-button" onClick={() => setRemoving(false)}>Wróć</button></div></div>
    : <><button type="button" className="primary-button" disabled={Boolean(saving) || preparing} onClick={submit}><span aria-live="polite">{saving || (preparing ? "Przygotowuję zdjęcia…" : "Zapisz")}</span></button>{draft.id && !saving && <button type="button" className="text-button danger-text" onClick={() => setRemoving(true)}>Usuń</button>}</>;
  return { draft, change, dirty: dirty || preparing, footer, submit, busy: Boolean(saving), onBusy: setPreparing };
}

function ServiceSheet({ draft: initial, config, trade, save, onClose }: { draft: ServiceDraft; config: BookingConfig; trade: Trade; save: SaveConfig; onClose: () => void }) {
  const { draft, change, dirty, footer, submit, busy, onBusy } = useDraft(initial, "service", trade.words, save, onClose), staff = config.resources.filter(item => item.is_active && item.kind !== "room"), tables = trade.key === "gastronomia";
  const durations = [...new Set([...DURATIONS, draft.duration_min])].sort((left, right) => left - right);
  return <Sheet open title={draft.id ? draft.name || "Usługa" : "Nowa usługa"} onClose={onClose} dirty={dirty} footer={footer}>
    <form className="cal-form" inert={busy} onSubmit={event => { event.preventDefault(); submit(); }}>
      <label className="ui-field"><span className="ui-label">Nazwa</span><input data-autofocus="" maxLength={120} placeholder={trade.services[0]?.name ? `np. ${trade.services[0].name}` : "np. Konsultacja"} value={draft.name} onChange={event => change({ name: event.target.value })} /></label>
      <div className="cal-two"><Choice label="Czas trwania" value={draft.duration_min} options={durations.map(value => ({ value, label: durationLabel(value) }))} onChange={duration_min => change({ duration_min })} /><MoneyInput label="Cena" hint="" valueGr={draft.price_gr} onChange={price_gr => change({ price_gr })} /></div>
      {draft.price_gr !== null && <Switch label="Cena „od”" checked={draft.price_from} onChange={price_from => change({ price_from })} />}
      <PhotoField label="Zdjęcia" hint="Klient obejrzy je przy wyborze usługi. Pierwsze jest główne." max={MAX_PHOTOS} onBusy={onBusy} photos={draft.photos} onChange={photos => change({ photos })} />
      <label className="ui-field"><span className="ui-label">Opis dla klienta</span><textarea rows={3} maxLength={1200} placeholder="Jak to wygląda, co jest w cenie, dla kogo." value={draft.description} onChange={event => change({ description: event.target.value })} /></label>
      <FeatureField label="Krótko o usłudze" hint="Hasła widać obok opisu. Kilka wpisz po przecinku. Własne podpowiemy przy następnej usłudze." placeholder="np. kawa gratis" suggestions={SERVICE_FEATURES} remembered={rememberedFeatures(config.services, SERVICE_FEATURES)} value={draft.features} onChange={features => change({ features })} />
      <DepositChoice settings={config.settings!} value={draft.deposit_gr} room={false} onChange={deposit_gr => change({ deposit_gr })} />
      <div className="ui-field"><span className="ui-label">Gdzie</span><Segmented label="Gdzie" value={draft.place} options={[{ value: "onsite", label: "U mnie" }, { value: "client", label: "U klienta" }, { value: "remote", label: "Zdalnie" }]} onChange={place => change({ place })} />{draft.place === "client" && <p className="ui-hint">Przy rezerwacji zapytamy klienta o adres.</p>}</div>
      {staff.length > 1 && <div className="ui-field"><span className="ui-label">Kto to robi</span><div className="cal-chips" role="group" aria-label="Kto to robi">{staff.map(item => { const all = !draft.resource_ids.length, on = all || draft.resource_ids.includes(item.id); return <button key={item.id} type="button" aria-pressed={on} onClick={() => { const next = (all ? staff.map(other => other.id) : draft.resource_ids).filter(id => id !== item.id || !on), list = on ? next : [...draft.resource_ids, item.id]; change({ resource_ids: list.length === staff.length || !list.length ? [] : list }); }}>{item.name}</button>; })}</div></div>}
      {!tables && <Stepper label="Ile osób naraz" hint={draft.capacity > 1 ? "Zajęcia grupowe: na jeden termin zapisze się kilka osób." : "1 = wizyta indywidualna."} value={draft.capacity} min={1} max={200} onChange={capacity => change({ capacity, ...(capacity < 2 ? { fixed_times: [] } : {}) })} />}
      {draft.capacity > 1 && <div className="ui-field"><span className="ui-label">Stałe godziny zajęć</span><p className="ui-hint">Bez stałych godzin klient wybierze dowolny wolny termin.</p>
        {draft.fixed_times.map((item, index) => <div key={index} className="cal-staff-row"><select aria-label="Dzień" value={item.weekday} onChange={event => change({ fixed_times: draft.fixed_times.map((other, position) => position === index ? { ...other, weekday: Number(event.target.value) } : other) })}>{WEEKDAY_NAMES.map((name, day) => <option key={name} value={day + 1}>{name}</option>)}</select><input type="time" step={300} aria-label="Godzina" value={minutesInput(parseTime(item.time) ?? 1080)} onChange={event => event.target.value && change({ fixed_times: draft.fixed_times.map((other, position) => position === index ? { ...other, time: event.target.value } : other) })} /><button type="button" className="text-button" onClick={() => change({ fixed_times: draft.fixed_times.filter((_, position) => position !== index) })}>Usuń</button></div>)}
        <button type="button" className="text-button" onClick={() => change({ fixed_times: [...draft.fixed_times, { weekday: ((draft.fixed_times.at(-1)?.weekday || 0) % 7) + 1, time: draft.fixed_times.at(-1)?.time || "18:00" }] })}><AppIcon name="add" size={16} /><span>Dodaj godzinę</span></button></div>}
      <label className="ui-field"><span className="ui-label">Jak się przygotować</span><textarea rows={2} maxLength={500} placeholder="np. przyjdź bez makijażu" value={draft.prep_note} onChange={event => change({ prep_note: event.target.value })} /><small className="ui-hint">Dołączymy to do potwierdzenia i przypomnienia.</small></label>
      <Choice label={`Zaproszenie na ${trade.words.next}`} hint="Tylko dla klientów, którzy zgodzili się na takie wiadomości." value={draft.recall_days || 0} options={recallChoices(draft.recall_days)} onChange={value => change({ recall_days: value || null })} />
      <Switch label="Można rezerwować online" checked={draft.online} onChange={online => change({ online })} />
      {draft.online && !draft.fixed_times.length && draft.duration_min > longestDay({ hours: config.hours, resources: staff.filter(item => !draft.resource_ids.length || draft.resource_ids.includes(item.id)) }) && <p className="ui-hint">Trwa dłużej niż Twój dzień pracy, więc na stronie rezerwacji jej nie pokazujemy. Klient umówi się wiadomością.</p>}
      <Switch label="Usługa aktywna" checked={draft.is_active} onChange={is_active => change({ is_active })} />
      <TonePicker value={draft.tone} onChange={tone => change({ tone })} />
      <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
    </form>
  </Sheet>;
}

function ResourceSheet({ draft: initial, config, trade, save, onClose }: { draft: ResourceDraft; config: BookingConfig; trade: Trade; save: SaveConfig; onClose: () => void }) {
  const [saved] = useState(() => initial.kind === "room" ? unitsOf(config.resources, initial.id) : null), [units, setUnits] = useState<Unit[] | null>(saved), [unitsIssue, setUnitsIssue] = useState("");
  // Numery zapisujemy na końcu: usunięcie głównego numeru przenosi całą kartę na następny pokój.
  // Podpis zdjęcia trzyma klucz pokoju z listy, bo nowy pokój nie ma jeszcze id.
  const marks = (photos: DraftPhoto[], rooms: Unit[] | null) => (rooms || []).map(unit => photos.filter(photo => photo.room_id === unit.key).map(photo => photo.id));
  const sameMarks = (photos: DraftPhoto[]) => JSON.stringify(marks(photos, units).map(ids => [...ids].sort())) === JSON.stringify(marks(initial.photos, saved).map(ids => [...ids].sort()));
  const finish = async (id: string, { photos }: ResourceDraft) => (sameUnits(units, saved) && sameMarks(photos)) || Boolean(await save({ action: "units", id, units: (units || []).map((unit, index) => ({ ...(unit.main || unit.id ? { id: unit.main ? id : unit.id } : {}), number: unit.number.trim(), note: unit.note.trim(), photos: marks(photos, units)[index] })) }));
  const check = () => { const problem = unitsError(units); setUnitsIssue(problem); if (problem) document.querySelector<HTMLElement>(".cal-units li input")?.focus(); return !problem; };
  const { draft, change, dirty, footer, submit, busy, onBusy } = useDraft(initial, "resource", trade.words, save, onClose, { check, finish, removal: saved && saved.length > 1 ? `Usunąć wszystkie pokoje z tej karty (${numbersText(saved.map(unit => ({ room_number: unit.number })))})? Zapisane pobyty zostaną, ale bez przypisania.` : undefined }), room = draft.kind === "room", table = trade.key === "gastronomia" && draft.kind === "station";
  const base = defaultHours(config.hours), rows: HoursRow[] = base.map(row => { const own = draft.hours?.[String(row.weekday)]; return own === undefined ? row : own ? { weekday: row.weekday, is_open: true, opens_at: own[0], closes_at: own[1] } : { ...row, is_open: false }; });
  const setRows = (next: HoursRow[]) => change({ hours: Object.fromEntries(hoursPayload(next).map(row => [String(row.weekday), row.is_open ? [row.opens_at, row.closes_at] as [string, string] : null])) });
  return <Sheet open title={draft.id ? draft.name || trade.staff.one : trade.staff.one} onClose={onClose} dirty={dirty || !sameUnits(units, saved)} footer={footer}>
    <form className="cal-form" inert={busy} onSubmit={event => { event.preventDefault(); submit(); }}>
      <label className="ui-field"><span className="ui-label">Nazwa</span><input data-autofocus="" maxLength={80} placeholder={trade.staff.example} value={draft.name} onChange={event => change({ name: event.target.value })} /></label>
      {room && <RoomUnits units={units} saved={saved} resources={config.resources} self={draft.id} name={draft.name} error={unitsIssue} signed={marks(draft.photos, units).some(ids => ids.length)} pick={draft.pick_room} onPick={pick_room => change({ pick_room })} onChange={next => { setUnits(next); setUnitsIssue(""); }}
        onToggle={on => { setUnitsIssue(""); if (!on) { setUnits(null); if (!saved && draft.name === plainName(initial.name) && initial.name) change({ name: initial.name }); return; } setUnits(saved || firstUnits(draft.name, draft.id, config.resources)); if (!saved) change({ name: plainName(draft.name) }); }} />}
      {(room || table) && <Stepper label={room ? "Ilu gości" : "Ile miejsc"} value={draft.capacity} min={1} max={60} onChange={capacity => change({ capacity })} />}
      {room && <MoneyInput label="Cena za noc" hint="Pokażemy gościom sumę za cały pobyt." valueGr={draft.price_gr} onChange={price_gr => change({ price_gr })} />}
      {room && <PhotoField label="Zdjęcia" hint="Zacznij od najładniejszego: pierwsze jest główne. Potem łazienka, kuchnia i widok z okna." max={MAX_PHOTOS} rooms={units && units.length > 1 ? units.map(unit => ({ key: unit.key, label: roomTag(unit.number.trim()) || "bez numeru" })) : []} onBusy={onBusy} photos={draft.photos} onChange={photos => change({ photos })} />}
      {draft.kind === "person" && <PhotoField label="Zdjęcie" hint={config.settings!.choose_resource ? "Klient zobaczy je przy wyborze osoby." : "Klient zobaczy je, gdy w Rezerwacjach online włączysz „Klient wybiera osobę”."} max={1} onBusy={onBusy} photos={draft.photos} onChange={photos => change({ photos })} />}
      {draft.kind !== "station" && <label className="ui-field"><span className="ui-label">{room ? "Opis dla gościa" : "Opis dla klienta"}</span><textarea rows={room ? 5 : 3} maxLength={1200} placeholder={room ? "np. Drewniany domek na skraju lasu. Na dole salon z kominkiem i aneks kuchenny, na górze dwie sypialnie." : "np. specjalizacja, doświadczenie"} value={draft.description} onChange={event => change({ description: event.target.value })} /></label>}
      {room && <FeatureField label="Udogodnienia" hint="Gość widzi je na karcie pokoju. Kilka wpisz po przecinku. Własne podpowiemy przy następnym pokoju." placeholder="np. wspólna kuchnia" suggestions={ROOM_FEATURES} remembered={rememberedFeatures(config.resources, ROOM_FEATURES)} value={draft.features} onChange={features => change({ features })} />}
      {room && <DepositChoice settings={config.settings!} value={draft.deposit_gr} room onChange={deposit_gr => change({ deposit_gr })} />}
      {!room && <><Switch label="Własne godziny pracy" description={draft.hours ? "" : "Teraz obowiązują godziny firmy."} checked={Boolean(draft.hours)} onChange={own => own ? setRows(base) : change({ hours: null })} />{draft.hours && <HoursEditor value={rows} onChange={setRows} />}</>}
      <Switch label="Widać w rezerwacjach online" checked={draft.online} onChange={online => change({ online })} />
      <Switch label="Aktywne w kalendarzu" checked={draft.is_active} onChange={is_active => change({ is_active })} />
      <TonePicker value={draft.tone} onChange={tone => change({ tone })} />
      <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
    </form>
  </Sheet>;
}
