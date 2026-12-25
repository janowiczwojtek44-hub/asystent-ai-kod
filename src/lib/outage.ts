/** Baza nie odpowiedziała. To co innego niż „nie ma takiej strony”: wystarczy spróbować za chwilę. */
export class OutageError extends Error {}

/** Przerywa, gdy któryś odczyt się nie udał. Inaczej brak odpowiedzi wyglądałby jak brak danych. */
export function mustRead(...answers: Array<{ error: { code?: string } | null }>) {
  const failed = answers.find(answer => answer.error)?.error;
  if (!failed) return;
  console.error("Database read failed", { code: failed.code || "network" });
  throw new OutageError("Database read failed");
}

export const SHORT_BREAK = "Usługa jest chwilowo niedostępna. Spróbuj ponownie za chwilę.";
