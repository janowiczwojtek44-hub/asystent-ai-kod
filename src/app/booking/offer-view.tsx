"use client";

import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import Glyph from "@/app/booking/glyph";
import { Sheet } from "@/app/ui/sheet";
import { money } from "@/lib/booking/money.mjs";
import type { PublicRoom } from "@/lib/booking/public-page";
import { unitText, type GuestUnit } from "@/lib/booking/rooms.mjs";
import { factLine, featureLine, hasDetails, photoSet } from "@/lib/booking/showcase.mjs";
import type { OfferPhoto } from "@/lib/booking/types";
import { pluralPl } from "@/lib/plural-pl.mjs";

/** To, co pokój i usługa mają wspólnego na stronie. */
export type Shown = { id: string; name: string; description: string; features: string[]; photos: OfferPhoto[]; units?: GuestUnit[] };
export const guests = (count: number) => `do ${count} ${count === 1 ? "osoby" : "osób"}`;

function Photo({ photo, alt, sizes, eager = false }: { photo: OfferPhoto; alt: string; sizes: string; eager?: boolean }) {
  // eslint-disable-next-line @next/next/no-img-element -- dwa gotowe rozmiary podaje aplikacja, bez optymalizatora na Workers
  return <img {...photoSet(photo)} sizes={sizes} width={photo.width} height={photo.height} alt={alt} loading={eager ? "eager" : "lazy"} decoding="async" className={photo.height > photo.width ? "is-tall" : undefined} />;
}
export function Mini({ photo, className }: { photo: OfferPhoto; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- mała miniatura podawana przez aplikację
  return <img src={photoSet(photo).src} width={photo.width} height={photo.height} alt="" loading="lazy" decoding="async" className={className} />;
}

/** Zdjęcia przesuwane palcem, strzałkami na ekranie albo na klawiaturze. `go`: zdjęcie wskazane z listy pokoi. */
function Gallery({ photos, name, go }: { photos: OfferPhoto[]; name: string; go: { index: number } | null }) {
  const track = useRef<HTMLDivElement>(null), [at, setAt] = useState(0), many = photos.length > 1;
  const show = (index: number) => { const node = track.current; if (node && index >= 0 && index < photos.length) node.scrollTo({ left: index * node.clientWidth, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); };
  useEffect(() => {
    const node = track.current;
    if (!go || !node) return;
    const behavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    node.scrollTo({ left: go.index * node.clientWidth, behavior }); node.scrollIntoView({ block: "nearest", behavior });
  }, [go]);
  const caption = photos[at]?.caption;
  const onKey = (event: KeyboardEvent) => { const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0; if (step) { event.preventDefault(); show(at + step); } };
  return <div className="book-gallery" role="group" aria-label={`Zdjęcia: ${name}`}>
    <div ref={track} className="book-gallery-track" tabIndex={many ? 0 : undefined} onKeyDown={onKey} onScroll={event => setAt(Math.round(event.currentTarget.scrollLeft / Math.max(1, event.currentTarget.clientWidth)))}>
      {photos.map((photo, index) => <Photo key={photo.id} photo={photo} alt={[name, photo.caption, many ? `zdjęcie ${index + 1} z ${photos.length}` : ""].filter(Boolean).join(", ")} sizes="(min-width: 761px) 540px, 100vw" eager={!index} />)}
    </div>
    {many && <><button type="button" className="is-back" aria-label="Poprzednie zdjęcie" disabled={!at} onClick={() => show(at - 1)}><Glyph name="left" /></button><button type="button" aria-label="Następne zdjęcie" disabled={at === photos.length - 1} onClick={() => show(at + 1)}><Glyph name="right" /></button><span aria-hidden="true">{at + 1} z {photos.length}</span></>}
    {caption && <strong aria-hidden="true">{caption}</strong>}
  </div>;
}

/** Wszystko o jednym pokoju albo usłudze: zdjęcia, cechy, pełny opis i przycisk, który prowadzi dalej. */
export function OfferDetails({ item, facts, price, action, onAction, onClose }: { item: Shown; facts: string; price: string; action: string; onAction: () => void; onClose: () => void }) {
  const [go, setGo] = useState<{ index: number } | null>(null), units = item.units || [];
  return <Sheet open center title={item.name} description={facts} onClose={onClose} footer={<><button type="button" className="primary-button" onClick={onAction}>{action}</button>{price && <p className="book-details-price">{price}</p>}</>}>
    <div className={`book-details ${item.photos.length ? "has-photos" : ""}`}>
      {item.photos.length > 0 && <Gallery photos={item.photos} name={item.name} go={go} />}
      {(item.features.length > 0 || item.description || units.length > 0) && <div>
        {units.length > 0 && <div className="book-units-list"><h3>Pokoje</h3><ol>{units.map(unit => { const index = item.photos.findIndex(photo => photo.unit === unit.id); return <li key={unit.id}><span><strong>{unit.tag}</strong>{unit.note && ` ${unit.note}`}</span>{index >= 0 && <button type="button" className="text-button" onClick={() => setGo({ index })}>Pokaż<span className="sr-only"> zdjęcie: {unitText(unit)}</span></button>}</li>; })}</ol></div>}
        {item.features.length > 0 && <ul>{item.features.map(feature => <li key={feature}><Glyph name="check" size={16} />{feature}</li>)}</ul>}
        {item.description && <p className="book-pre">{item.description}</p>}
      </div>}
    </div>
  </Sheet>;
}

/** Pozycja na liście: kliknięcie wybiera, zdjęcie i „Zdjęcia i opis” otwierają szczegóły. */
export function Option({ item, facts, price, onPick, onDetails }: { item: Shown; facts: ReactNode; price: string; onPick: () => void; onDetails: () => void }) {
  const cover = item.photos[0];
  return <div className={`book-option ${cover ? "has-photo" : ""}`}>
    {cover && <button type="button" className="book-option-photo" tabIndex={-1} aria-hidden="true" onClick={onDetails}><Mini photo={cover} /></button>}
    <button type="button" className="book-option-main" onClick={onPick}><span><strong>{item.name}</strong>{item.description && <small className="is-short">{item.description}</small>}<small>{facts}</small></span>{price && <b>{price}</b>}</button>
    {hasDetails(item) && <button type="button" className="text-button book-option-more" onClick={onDetails}>{cover ? "Zdjęcia i opis" : "Więcej"}<span className="sr-only">: {item.name}</span></button>}
  </div>;
}

/** Który z takich samych pokoi. Domyślnie „Obojętnie”: wtedy dostajemy najlepiej pasujący wolny. */
export function UnitPicker({ room, value, onPick }: { room: PublicRoom & { free?: string[] }; value: string; onPick: (unitId: string) => void }) {
  const option = (id: string, title: string, note: string, photo?: OfferPhoto, off = false) => <label key={id || "any"} className={off ? "is-off" : undefined}>
    <input type="radio" name="book-unit" value={id} checked={value === id} disabled={off} onChange={() => onPick(id)} />{photo && <Mini photo={photo} />}<span><strong>{title}</strong>{note && <small>{note}</small>}</span></label>;
  return <fieldset className="book-units"><legend className="sr-only">Który pokój?</legend>
    {option("", "Obojętnie", "Damy Ci wolny pokój, który najlepiej pasuje.")}
    {room.units.map(unit => { const taken = !room.free?.includes(unit.id); return option(unit.id, unit.tag, taken ? `${unit.note ? `${unit.note}, ` : ""}w tym czasie zajęty` : unit.note, room.photos.find(photo => photo.unit === unit.id), taken); })}
  </fieldset>;
}

const SHOWN = 6;
/** Pokoje nad kalendarzem. Gość najpierw wybiera, gdzie chce spać, a dopiero potem kiedy. */
export function RoomCards({ rooms, onOpen }: { rooms: PublicRoom[]; onOpen: (room: PublicRoom) => void }) {
  const [all, setAll] = useState(false), pictures = rooms.some(room => room.photos.length);
  return <section className="book-rooms" aria-labelledby="book-rooms">
    <h2 id="book-rooms">{rooms.length === 1 ? "Tu będziesz spać" : "Pokoje i domki"}</h2>
    <ul>{rooms.slice(0, all ? rooms.length : SHOWN).map((room, index) => <li key={room.id}><button type="button" onClick={() => onOpen(room)}>
      {pictures && <span className="book-room-photo">{room.photos[0] ? <Photo photo={room.photos[0]} alt="" sizes="(min-width: 761px) 460px, 80vw" eager={index < 2} /> : <i aria-hidden="true">{room.name.charAt(0).toUpperCase()}</i>}{room.photos.length > 1 && <em>{room.photos.length} {pluralPl(room.photos.length, ["zdjęcie", "zdjęcia", "zdjęć"])}</em>}</span>}
      <span className="book-room-text"><span><strong>{room.name}</strong>{room.priceGr ? <b>{money(room.priceGr)} <small>za noc</small></b> : null}</span>
        <small>{factLine([guests(room.capacity), featureLine(room.features, 4)])}</small>{room.description && <small className="is-short">{room.description}</small>}</span>
    </button></li>)}</ul>
    {!all && rooms.length > SHOWN && <button type="button" className="secondary-button" onClick={() => setAll(true)}>Pokaż wszystkie ({rooms.length})</button>}
  </section>;
}
