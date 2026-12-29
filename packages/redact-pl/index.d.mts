/** Znacznik, np. "[OSOBA_1]" → prawdziwa wartość. Trzymaj go po swojej stronie. */
export type RedactionMap = Record<string, string>;
export type RedactionOptions = {
  /** Znane imiona i nazwiska, np. nadawca maila. Ukrywamy je także odmienione. */
  names?: string[];
  /** Teksty, które AI i tak dostaje (np. dane firmy). Imion, telefonów i adresów, które w nich są, nie ukrywamy. */
  keep?: string[];
};
export function senderDisplayName(sender: string | null | undefined): string;
export function redactPersonalData(text: string | null | undefined, options?: RedactionOptions): { text: string; map: RedactionMap };
export function redactParts(parts: Array<string | null | undefined>, options?: RedactionOptions): { parts: string[]; map: RedactionMap; restore: (value: string | null | undefined) => string };
export function restorePersonalData(text: string | null | undefined, map: RedactionMap): string;
/** Jak restorePersonalData, ale dla odpowiedzi do tej osoby: „Hej [OSOBA_1]!” → „Hej Anno!”, a bez znanego imienia „Hej!”. */
export function restoreReply(text: string | null | undefined, map: RedactionMap): string;
export function replaceTokens(text: string | null | undefined, replacement?: (type: string) => string): string;
/** Miejsca, w których tekst mówi o konkretnej osobie. */
export function findPeople(text: string | null | undefined, isKept?: (word: string) => boolean): Array<{ start: number; end: number }>;
/** Odmienione formy polskiego imienia albo nazwiska. */
export function inflectName(word: string): string[];
/** Mianownik małą literą: „Kasi” i „Kasię” → „kasia”. */
export function baseName(word: string): string;
