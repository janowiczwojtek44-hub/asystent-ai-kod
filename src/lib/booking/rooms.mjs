// Kilka takich samych pokoi na jednej karcie. Gość widzi „Pokój dwuosobowy”, właściciel „Pokój dwuosobowy, nr 4”.
// Każdy pokój jest osobnym wierszem oferty; bliźniacze wskazują na główny (twin_of) i mają po nim nazwę, cenę i opis.

/** Numery po ludzku: 2, 10, 12A, poddasze. */
const byNumber = (left, right) => String(left.room_number || "").localeCompare(String(right.room_number || ""), "pl", { numeric: true, sensitivity: "base" });
/** „nr 4”, a gdy zamiast numeru jest nazwa: „poddasze”. */
export const roomTag = number => !number ? "" : /^\d/.test(number) ? `nr ${number}` : String(number);
/** Nazwa dla właściciela. Gość dostaje samą nazwę karty. */
export const roomLabel = (name, number) => [name, roomTag(number)].filter(Boolean).join(", ");
/** Pokój, który reprezentuje całą kartę. */
export const cardId = room => room.twin_of || room.id;
export const sameCard = (rooms, id) => { const known = rooms.find(room => room.id === id), card = known ? cardId(known) : id; return rooms.filter(room => cardId(room) === card); };

/** Bliźniacze pokoje obok siebie, w miejscu głównego, po kolei numerami. */
export function inCardOrder(resources) {
  const twins = new Map();
  for (const room of resources) if (room.twin_of) twins.set(room.twin_of, [...(twins.get(room.twin_of) || []), room]);
  const known = new Set(resources.map(room => room.id));
  return resources.filter(room => !room.twin_of || !known.has(room.twin_of)).flatMap(room => twins.has(room.id) ? [room, ...twins.get(room.id)].sort(byNumber) : [room]);
}

/** Karty oferty: główna pozycja i wszystkie jej prawdziwe pokoje. */
export const roomCards = resources => resources.filter(item => !item.twin_of).map(item => ({ ...item, rooms: item.kind === "room" ? sameCard(resources, item.id).sort(byNumber) : [item] }));

/** „nr 3, 4, 5” na karcie w ofercie. */
export const numbersText = rooms => { const numbers = rooms.map(room => room.room_number).filter(Boolean); return !numbers.length ? "" : `${/^\d/.test(numbers[0]) ? "nr " : ""}${numbers.join(", ")}`; };
/** Numer zapisany w nazwie pokoju: „Pokój nr 4” -> 4, „Pokój 12A” -> 12A. */
export const numberInName = name => String(name || "").match(/(?:^|[\s.])(\d{1,4}[a-zA-Z]?)\s*$/)?.[1] || "";
/** Podpowiedź kolejnego numeru: po 3 i 4 jest 5. */
export function nextNumber(numbers) {
  const used = numbers.map(number => parseInt(number, 10)).filter(Number.isFinite), taken = new Set(numbers.map(number => String(number).trim().toLowerCase()));
  let next = used.length ? Math.max(...used) + 1 : 1;
  while (taken.has(String(next))) next++;
  return String(next);
}

/** Podpis pokoju dla gościa: „nr 4: widok na staw”. */
export const unitText = ({ tag, note }) => [tag, note].filter(Boolean).join(": ");
/**
 * Prawdziwe pokoje z karty, które pokazujemy gościowi: numer i to, czym się różnią. Pusto, dopóki właściciel
 * nie opisze któregoś pokoju ani nie podpisze zdjęcia; wtedy numery zna tylko on.
 */
export function guestUnits(card, rooms) {
  const known = rooms.length > 1 ? new Set((card.photos || []).map(photo => photo.room_id)) : new Set();
  if (rooms.length < 2 || !rooms.some(room => room.room_note || known.has(room.id))) return [];
  return [...rooms].sort(byNumber).map(room => ({ id: room.id, tag: roomTag(room.room_number), note: room.room_note || "" }));
}
/** Karta oczami gościa: pokoje do obejrzenia, podpisy zdjęć i to, czy pokój można wybrać. */
export function guestCard(card, resources) {
  const units = guestUnits(card, sameCard(resources, card.id)), named = new Map(units.map(unit => [unit.id, unit]));
  const photos = (card.photos || []).map(({ room_id: room, ...photo }) => named.has(room) ? { ...photo, unit: room, caption: unitText(named.get(room)) } : photo);
  return { photos, units, pick: units.length > 0 && card.pick_room !== false };
}

const DAY = 86400000, FAR = 30;
/**
 * Ile wolnych nocy zostałoby dookoła pobytu w tym pokoju. Im mniej, tym lepiej: goście trafiają do pokoi,
 * w których już ktoś jest tuż przed nimi albo po nich, a pozostałe zostają wolne na dłuższe pobyty.
 */
export function slackAround(roomId, from, to, stays) {
  let before = FAR, after = FAR;
  for (const stay of stays) {
    if (stay.resourceId !== roomId) continue;
    if (stay.to <= from) before = Math.min(before, Math.round((from - stay.to) / DAY));
    else if (stay.from >= to) after = Math.min(after, Math.round((stay.from - to) / DAY));
  }
  return before + after;
}

/** Wolne pokoje zebrane w karty, które widzi gość. `roomIds`: prawdziwe wolne pokoje tej karty, najlepszy pierwszy. */
export function cardOffers(offers, resources) {
  const cards = new Map(), known = new Map(resources.map(room => [room.id, room]));
  for (const offer of offers) {
    const room = known.get(offer.id);
    if (!room) continue;
    const id = cardId(room), card = cards.get(id);
    if (card) card.roomIds.push(offer.id); else cards.set(id, { ...offer, id, roomIds: [offer.id] });
  }
  return [...cards.values()];
}

// Wybór „pierwszy wolny z tej karty” w formularzu i w szybkim wpisie. Pokój wskazuje dopiero serwer.
const CARD = "card:";
export const cardChoice = id => `${CARD}${id}`;
/** Karta wybrana zamiast konkretnego pokoju; null = wybrano pokój, osobę albo „kto wolny”. */
export const chosenCard = value => typeof value === "string" && value.startsWith(CARD) ? value.slice(CARD.length) : null;
/** Pozycja oferty, z której bierzemy cenę i nazwę. */
export const chosenItem = (resources, value) => resources.find(item => item.id === (chosenCard(value) || value));
/** Pobyt jest w grafiku podpisany gościem, tak samo jak rezerwacja online. */
export const NO_GUEST = "Wpisz imię i nazwisko gościa.";
/** Cena pobytu z cennika: stawka pokoju razy noce, tak samo jak przy rezerwacji online. Bez stawki nie zgadujemy. */
export const stayPrice = (room, nights) => room?.price_gr && nights > 0 ? room.price_gr * nights : null;
