const AFTER = "Odbierz go w zakładce Użytkownicy, a potem usuń.";

function noun(count) {
  if (count === 1) return "aktywne przypisanie";
  const tens = count % 100, ones = count % 10;
  return ones >= 2 && ones <= 4 && (tens < 12 || tens > 14) ? "aktywne przypisania" : "aktywnych przypisań";
}

/** Komunikat dla administratora, gdy pakietu nie da się usunąć, bo ktoś go teraz ma (szczegóły z bazy w JSON). */
export function packageHoldersMessage(details) {
  let info;
  try { info = JSON.parse(details); } catch { info = null; }
  const count = Number(info?.count);
  if (!Number.isInteger(count) || count < 1) return `Ktoś ma teraz ten pakiet. ${AFTER}`;
  const until = info.until ? new Date(info.until) : null;
  const when = until && !Number.isNaN(until.getTime())
    ? `do ${until.toLocaleDateString("pl-PL", { timeZone: "Europe/Warsaw", day: "2-digit", month: "2-digit", year: "numeric" })}`
    : "bezterminowo";
  return `Pakiet ma teraz ${count} ${noun(count)} (${when}). ${AFTER}`;
}
