"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import AppIcon from "@/app/app-icon";
import { Segmented, Sheet } from "@/app/ui/sheet";
import { api, errorText } from "@/app/calendar/api";
import { CopyButton, useTouch } from "@/app/calendar/composer";
import { ContactSwitch, useContactChoice } from "@/app/calendar/contact-choice";
import { CARD_SIZE, cardFile, cardFont, drawCard, MOODS, moodScene, type CardData, type CardFormat, type SkyMood } from "@/app/calendar/share-card";
import { money } from "@/lib/booking/money.mjs";
import { formatPhone } from "@/lib/booking/phone.mjs";
import { cardLines, hourRows, roomRows, SHARE_CATEGORY, shareText, weekendRows, type ShareRow } from "@/lib/booking/share.mjs";
import { rooms as allRooms } from "@/lib/booking/view";
import type { BookingConfig, FreeDay } from "@/lib/booking/types";

type View = CardFormat | "text";
type Nights = Array<{ day: string; rooms: string[] }>;
type Free = { key: string; days?: FreeDay[]; nights?: Nights };
const HEADING = { hours: "Wolne terminy", rooms: "Wolne terminy", weekends: "Wolne weekendy" };

/** Grafika albo szkic posta trafia do galerii firmy, a stamtąd do modułu Social media. Nic nie publikujemy sami. */
async function saveDraft(organizationId: string, file: File, text: string) {
  const { createClient } = await import("@/lib/supabase/client"), supabase = createClient(), { data: { user } } = await supabase.auth.getUser();
  if (!user) throw new Error("Zaloguj się ponownie, żeby zapisać szkic.");
  const path = `${organizationId}/${crypto.randomUUID()}.jpg`, bucket = supabase.storage.from("organization-media");
  const { error } = await bucket.upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error("Nie udało się zapisać grafiki. Spróbuj ponownie.");
  const { data: row } = await supabase.from("social_media_assets").insert({ organization_id: organizationId, storage_path: path, mime_type: file.type, byte_size: file.size, asset_name: file.name, categories: [SHARE_CATEGORY], created_by: user.id }).select("id").single();
  if (!row) { await bucket.remove([path]); throw new Error("Nie udało się zapisać grafiki w galerii."); }
  await api("POST", "/api/social/posts", { body: text, platforms: ["facebook", "instagram"], source: "manual", mediaIds: [row.id] });
}

/** Wolne terminy jako grafika na relację, post albo sam tekst. Klienci widzą tylko to, co zostawisz zaznaczone. */
export default function ShareSheet({ config, today, organizationId, canPost, onClose }: { config: BookingConfig; today: string; organizationId: string; canPost: boolean; onClose: () => void }) {
  const settings = config.settings!, stays = settings.mode === "stays", services = config.services.filter(item => item.is_active && item.online), rooms = useMemo(() => allRooms(config).filter(room => room.online), [config]);
  const [view, setView] = useState<View>("story"), [mood, setMood] = useState<SkyMood>("dusk"), [serviceId, setServiceId] = useState(services[0]?.id || ""), [span, setSpan] = useState("7"), [perDay, setPerDay] = useState("5"), [weekends, setWeekends] = useState(false);
  const [heading, setHeading] = useState<string | null>(null), [custom, setCustom] = useState<string | null>(null), [off, setOff] = useState<ReadonlySet<string>>(new Set()), [free, setFree] = useState<Free | null>(null), [error, setError] = useState("");
  const [family, setFamily] = useState(""), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false), canvas = useRef<HTMLCanvasElement>(null), touch = useTouch(), [contact, setContact] = useContactChoice(organizationId);
  const url = stays ? `/api/visits/free?stays=1&from=${today}&days=62` : `/api/visits/free?online=1&from=${today}&days=${span}${serviceId ? `&service=${serviceId}` : ""}`;

  const [logo, setLogo] = useState<HTMLImageElement | null>(null), logoUrl = config.business.logoUrl;
  useEffect(() => { void cardFont().then(setFamily); }, []);
  // Obrazek z obcej strony zablokowałby zapis grafiki, więc rysujemy tylko logo wgrane do aplikacji.
  useEffect(() => {
    if (!logoUrl.startsWith("/logo/")) return setLogo(null);
    const image = new Image(); let gone = false;
    image.src = logoUrl;
    image.decode().then(() => { if (!gone) setLogo(image); }, () => null);
    return () => { gone = true; };
  }, [logoUrl]);
  useEffect(() => {
    let gone = false;
    setError("");
    api<Omit<Free, "key">>("GET", url).then(data => { if (!gone) setFree({ key: url, ...data }); }).catch(caught => { if (!gone) setError(errorText(caught)); });
    return () => { gone = true; };
  }, [url]);

  const service = services.find(item => item.id === serviceId), prices = rooms.flatMap(room => room.price_gr ? [room.price_gr] : []);
  const detail = stays ? prices.length ? `Noc od ${money(Math.min(...prices))}` : "" : service ? `${service.name}${service.price_gr ? `, ${service.price_from ? "od " : ""}${money(service.price_gr)}` : ""}` : "";
  const all = useMemo<ShareRow[]>(() => !free ? [] : stays ? weekends ? weekendRows(free.nights || [], rooms) : roomRows(free.nights || [], rooms, settings.min_nights)
    : hourRows((free.days || []).map(day => ({ day: day.day, labels: day.slots.map(slot => slot.label) })), Number(perDay)), [free, stays, weekends, rooms, settings.min_nights, perDay]);
  const rows = useMemo(() => all.flatMap(row => { const items = row.items.filter(item => !off.has(item.key)); return items.length ? [{ ...row, items }] : []; }), [all, off]);
  const title = heading ?? HEADING[!stays ? "hours" : weekends ? "weekends" : "rooms"], bookingUrl = settings.online_enabled ? config.bookingUrl : "", savedPhone = config.business.phone ? formatPhone(config.business.phone) : "", phone = contact ? savedPhone : "", address = contact ? config.business.address : "";
  const reserve = stays ? "pobyt" : settings.trade === "gastronomia" ? "stolik" : "";
  const made = shareText({ heading: title, detail, rows, bookingUrl, phone, businessName: config.business.name, reserve }), text = custom ?? made;
  const card = useMemo<CardData>(() => ({
    heading: title, detail, rows, empty: "Wszystko jest już zajęte.", more: bookingUrl ? "Kolejne terminy na stronie rezerwacji" : "Zapytaj o kolejne terminy", business: config.business.name, day: today, mood, logo,
    lines: cardLines({ bookingUrl, phone, address, reserve }),
  }), [title, detail, rows, bookingUrl, phone, address, config.business.name, today, mood, logo, reserve]);
  useEffect(() => { if (view !== "text" && family && canvas.current) drawCard(canvas.current, card, view, family); }, [card, view, family]);
  useEffect(() => { setSaved(false); }, [card, text]);

  const name = `wolne-terminy-${today}.jpg`, loading = !free || free.key !== url;
  const toggle = (key: string) => setOff(current => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });
  const run = async (task: () => Promise<void>) => { setBusy(true); setError(""); try { await task(); } catch (caught) { if (!(caught instanceof DOMException && caught.name === "AbortError")) setError(errorText(caught)); } finally { setBusy(false); } };
  const download = (file: File) => { const link = document.createElement("a"), href = URL.createObjectURL(file); link.href = href; link.download = file.name; link.click(); setTimeout(() => URL.revokeObjectURL(href), 10_000); };
  const share = () => run(async () => {
    if (view === "text") return void await navigator.share({ text });
    const file = await cardFile(canvas.current!, name);
    // Część aplikacji przyjmuje sam obraz, dlatego tekst trafia też do schowka.
    if (!navigator.canShare?.({ files: [file] })) return download(file);
    await navigator.clipboard?.writeText(text).catch(() => null);
    await navigator.share({ files: [file], text });
  });
  const draft = () => run(async () => {
    const sheet = document.createElement("canvas");
    drawCard(sheet, card, "post", family);
    await saveDraft(organizationId, await cardFile(sheet, name), text);
    setSaved(true);
  });
  const nativeShare = touch && typeof navigator !== "undefined" && "share" in navigator;

  return <Sheet open wide title="Pokaż wolne terminy" description="Grafika i tekst powstają z Twojego kalendarza. Klienci widzą tylko to, co zostawisz." onClose={onClose} footer={<>
    {nativeShare ? <button type="button" className="primary-button" disabled={busy || loading} onClick={() => void share()}><AppIcon name="share" size={17} /><span>Udostępnij</span></button>
      : view === "text" ? <CopyButton text={text} label="Kopiuj tekst" className="primary-button" />
      : <button type="button" className="primary-button" disabled={busy || loading} onClick={() => void run(async () => download(await cardFile(canvas.current!, name)))}><AppIcon name="document-download" size={17} /><span>Pobierz grafikę</span></button>}
    {(nativeShare || view !== "text") && <CopyButton text={text} label="Kopiuj tekst" />}
    {canPost && <button type="button" className="secondary-button" disabled={busy || loading || saved || !rows.length} onClick={() => void draft()}>{saved ? "Zapisano szkic" : "Zapisz szkic posta"}</button>}
  </>}>
    <div className="share">
      <div className="share-view">
        <Segmented label="Co przygotować" value={view} onChange={setView} options={[{ value: "story", label: "Relacja" }, { value: "post", label: "Post" }, { value: "text", label: "Tekst" }]} />
        {view === "text" ? <><textarea aria-label="Tekst do wklejenia" rows={14} maxLength={3000} value={text} onChange={event => setCustom(event.target.value)} />{custom !== null && custom !== made && <button type="button" className="text-button" onClick={() => setCustom(null)}>Przywróć tekst z kalendarza</button>}</>
          : <><div className={`share-card is-${view}`} style={{ aspectRatio: `${CARD_SIZE[view].width} / ${CARD_SIZE[view].height}` }}><canvas ref={canvas} role="img" aria-label={`Podgląd grafiki: ${title}. ${rows.map(row => `${row.title}: ${row.items.map(item => item.label).join(", ")}`).join(". ")}`} /></div>
            <div className="share-moods" role="group" aria-label="Pora dnia na grafice">{MOODS.map(item => { const sky = moodScene(today, item.value); return <button key={item.value} type="button" aria-pressed={mood === item.value} onClick={() => setMood(item.value)}><i style={{ background: `linear-gradient(${sky.top}, ${sky.mid} 58%, ${sky.low})` }} aria-hidden="true" />{item.label}</button>; })}</div></>}
      </div>
      <div className="share-form">
        {error && <p className="form-message error" role="alert">{error}</p>}
        {saved && <p className="form-message success" role="status">Szkic z grafiką czeka w Social media. <Link href="/social?tab=posts">Otwórz i zatwierdź</Link></p>}
        <label className="ui-field"><span>Nagłówek</span><input maxLength={48} value={title} onChange={event => setHeading(event.target.value)} /></label>
        {!stays && services.length > 1 && <label className="ui-field"><span>Usługa</span><select value={serviceId} onChange={event => { setServiceId(event.target.value); setOff(new Set()); }}>{services.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
        {stays ? <Segmented label="Co pokazać" value={weekends ? "weekends" : "rooms"} onChange={value => setWeekends(value === "weekends")} options={[{ value: "rooms", label: "Wszystkie noce" }, { value: "weekends", label: "Weekendy" }]} />
          : <div className="share-range"><Segmented label="Ile dni" value={span} onChange={setSpan} options={[{ value: "3", label: "3 dni" }, { value: "7", label: "Tydzień" }, { value: "14", label: "2 tygodnie" }]} /><Segmented label="Ile godzin w jednym dniu" value={perDay} onChange={setPerDay} options={[{ value: "3", label: "3 godz." }, { value: "5", label: "5" }, { value: "8", label: "8" }]} /></div>}
        <ContactSwitch address={config.business.address} phone={savedPhone} shown={contact} onChange={setContact} />
        <div className="share-rows" aria-busy={loading}>
          {loading ? <div className="cal-skeleton" aria-hidden="true" /> : all.length ? <><p className="ui-hint">Kliknij {stays ? "termin" : "godzinę"}, żeby {stays ? "go" : "jej"} nie pokazywać.</p>{all.map(row => <div key={row.key}><strong>{row.title}</strong><div>{row.items.map(item => <button key={item.key} type="button" aria-pressed={!off.has(item.key)} onClick={() => toggle(item.key)}>{item.label}</button>)}</div></div>)}</>
            : <p className="ui-hint">{stays ? "W najbliższych dwóch miesiącach nie ma wolnych nocy." : "W tym czasie nie ma wolnych godzin. Wybierz dłuższy okres albo inną usługę."}</p>}
        </div>
      </div>
    </div>
  </Sheet>;
}
