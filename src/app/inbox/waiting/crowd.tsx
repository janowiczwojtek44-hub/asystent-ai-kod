"use client";

import type { CSSProperties } from "react";
import AppIcon from "@/app/app-icon";
import { initials } from "@/app/ui/workspace";

/** Tyle osób z inicjałami i tyle małych kółek mieści się czytelnie obok liczby. */
const FACES = 18, DOTS = 150;
/** Co tyle liczba rośnie o jeden, a w tłumie pojawia się kolejna czekająca osoba. */
export const beat = (waiting: number) => Math.max(28, Math.min(150, 1100 / Math.max(1, waiting)));

/**
 * Wszyscy, którzy napisali, w jednym tłumie. Kto ma odpowiedź, jest małym kółkiem, a kto czeka, ma inicjały:
 * to konkretna osoba, a nie statystyka. `thanked`: ktoś, komu właśnie odpisaliśmy, przez chwilę z ptaszkiem.
 */
export default function Crowd({ people, waiting, names, thanked = "", play = false }: { people: number; waiting: number; names: string[]; thanked?: string; play?: boolean }) {
  const faces: Array<{ name: string; ok?: boolean }> = [...(thanked ? [{ name: thanked, ok: true }] : []), ...Array.from({ length: Math.min(waiting, FACES) }, (_, index) => ({ name: names[index] || "" }))];
  const late = Math.max(0, waiting - FACES), calm = Math.max(0, people - waiting - (thanked ? 1 : 0)), dots = Math.min(DOTS, calm + late), total = faces.length + dots;
  if (!total) return null;
  // Im mniej osób, tym większe kółka, więc tłum zawsze wypełnia podobne miejsce. Ktoś z inicjałami zajmuje cztery pola.
  const cell = Math.round(Math.max(15, Math.min(27, Math.sqrt(64000 / (dots + faces.length * 4)) - 5)));
  // Osoby z inicjałami stoją równo w całym tłumie, a nie razem na początku.
  const places = new Map(faces.map((face, index) => [Math.floor((index + .5) * total / faces.length), { face, index }]));
  let dot = 0;
  return <div className={`wait-crowd${play ? " is-new" : ""}`} style={{ "--beat": `${beat(waiting)}ms`, "--size": cell } as CSSProperties} aria-hidden="true">
    {Array.from({ length: total }, (_, at) => {
      const place = places.get(at), style = { "--at": at / total, "--turn": place ? place.index : 0 } as CSSProperties;
      if (place) return <b key={`face-${place.face.name || place.index}`} className={place.face.ok ? "is-ok" : ""} style={style}>{place.face.ok ? <AppIcon name="tick-circle" size={20} /> : place.face.name ? initials(place.face.name) : ""}</b>;
      return <i key={`dot-${dot}`} className={dot++ < late ? "is-late" : ""} style={style} />;
    })}
    {calm + late > DOTS && <span className="wait-crowd-more">i {calm + late - DOTS} więcej</span>}
  </div>;
}
