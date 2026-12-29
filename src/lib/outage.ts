/** Baza nie odpowiedziała. To co innego niż „nie ma takiej strony”: wystarczy spróbować za chwilę. */
export class OutageError extends Error {}

/** Przerywa, gdy któryś odczyt się nie udał. Inaczej brak odpowiedzi wyglądałby jak brak danych. */
export function mustRead(...answers: Array<{ error: { code?: string } | null }>) {
  const failed = answers.find(answer => answer.error)?.error;
  if (!failed) return;
  console.error("Database read failed", { code: failed.code || "network" });
  throw new OutageError("Database read failed");
}

/**
 * Zapis, którego nie wolno zgubić. true: zapisane. false: nie ma czego ponawiać, bo wiersz już jest (23505) albo baza nigdy go nie przyjmie
 * (klasy 22 i 23: złe dane). Każdy inny błąd przerywa, żeby nadawca spróbował jeszcze raz.
 */
export function mustSave(answer: { error: { code?: string } | null }) {
  if (!answer.error) return true;
  const code = answer.error.code || "network";
  if (code === "23505") return false;
  console.error("Database write failed", { code });
  if (/^2[23]/.test(code)) return false;
  throw new OutageError("Database write failed");
}

/**
 * Czy błąd znaczy „baza chwilowo nie odpowiada”. Brak kodu to zerwane połączenie albo przekroczony limit zapytań. Odmowa bazy
 * (brak uprawnień, złe dane) ma własny kod i ponowienie jej nie zmieni.
 */
export const isOutage = (error: { code?: string } | null | undefined) => Boolean(error) && (!error!.code || /^(08|40|53|55P|57|58|XX|PGRST00)/.test(error!.code));

/** Jak mustRead, ale przerywa tylko przy awarii. Odmowę bazy zostawia wywołującemu, bo to jest odpowiedź, a nie jej brak. */
export function mustReach(...answers: Array<{ error: { code?: string } | null }>) {
  mustRead(...answers.filter(answer => isOutage(answer.error)));
}

export const SHORT_BREAK = "Usługa jest chwilowo niedostępna. Spróbuj ponownie za chwilę.";
