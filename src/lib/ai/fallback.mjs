// Co robić, gdy model AI zawiedzie: kiedy sięgnąć po zapasowy, kiedy spróbować
// jeszcze raz i który błąd pokazać. Bez dostępu do sieci i bazy, więc łatwo to sprawdzić testem.

/** Awaria u dostawcy: model przeciążony, wycofany albo niedostępny. Nie wina wiadomości ani ustawień klienta. */
export const OUTAGE_CODES = new Set(["provider_model_busy", "provider_model_unavailable", "provider_unavailable", "provider_network_error"]);

/** Błędy, które usunie tylko właściciel klucza: zły klucz albo brak środków na koncie dostawcy. */
export const OWNER_ACTION_CODES = new Set(["provider_credentials_rejected", "provider_no_credits"]);

/**
 * Błędy, po których zapasowy model może pomóc. Limit konta jest wspólny dla wszystkich
 * modeli, więc po nim nie przełączamy.
 */
export const FALLBACK_CODES = new Set([...OUTAGE_CODES, "provider_timeout", "provider_empty_response", "provider_invalid_output", "provider_request_rejected"]);

/** Po tych błędach ten sam model może odpowiedzieć już za chwilę. */
const PASSING_CODES = new Set(["provider_model_busy", "provider_unavailable", "provider_network_error", "provider_empty_response"]);

/** Który z kilku błędów powie najwięcej. Wycofany zapas nie może zasłonić tego, że główny model jest tylko zajęty. */
const MOST_HELPFUL = ["provider_model_busy", "provider_timeout", "provider_network_error", "provider_unavailable", "provider_empty_response", "provider_invalid_output", "provider_model_unavailable", "provider_request_rejected"];

/** @param {{ code: string, status: number }[]} errors */
export function mostHelpfulError(errors) {
  const last = errors[errors.length - 1];
  // Błąd, po którym nie szukamy dalej (np. limit konta), jest zawsze ostatni i rozstrzyga.
  if (!last || !FALLBACK_CODES.has(last.code)) return last ?? { code: "provider_unavailable", status: 502 };
  return MOST_HELPFUL.map(code => errors.find(error => error.code === code)).find(Boolean) ?? last;
}

/** Litery spoza alfabetu łacińskiego: cyrylica, znaki koreańskie, chińskie, arabskie… Emotikony i pogrubione litery z mediów społecznościowych to nie one. */
const OTHER_LETTER = /(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])\p{L}/u;
const OTHER_LANGUAGE = /ukrai|rosyj|russia|białorus|belarus|bułgar|bulgar|serbs|serbia|macedo|greck|grecj|greek|arabsk|arabic|hebraj|hebrew|chińsk|chinese|japoń|japan|koreań|korean|tajsk|thai|gruzi|ormia|persk|hindi|tłumacz/i;
/**
 * Modele potrafią wtrącić w polskie zdanie koreańskie albo chińskie słowo. `source`: wszystko, co model dostał.
 * Gdy ktoś sam pisze takim alfabetem albo prosi o taki język, obce litery są na miejscu.
 */
export function strayLetters(answer, source = "") {
  const text = String(answer || "").replace(/\\u([0-9a-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  return OTHER_LETTER.test(text) && !OTHER_LETTER.test(String(source || "")) && !OTHER_LANGUAGE.test(String(source || ""));
}

/**
 * Pyta modele po kolei, aż któryś da odpowiedź, którą umiemy odczytać.
 * `rounds` > 1: gdy wszystkie zawiodły chwilowo, próbujemy jeszcze raz po krótkiej przerwie.
 * Odpowiedź nieczytelna dla `accept` też uruchamia zapas; gdy zapasu już nie ma, oddajemy ją
 * wywołującemu, który sam powie klientowi, co poszło nie tak.
 */
export async function askModels({ models, ask, accept, rounds = 1, pauseMs = 1500, signal, onError, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
  const errors = [];
  let unreadable = null, candidates = models;
  for (let round = 0; round < rounds && candidates.length; round++) {
    if (round) await sleep(pauseMs);
    const again = [];
    for (const model of candidates) {
      if (signal?.aborted) return { ok: false, error: { code: "request_cancelled", status: 499 } };
      try {
        const value = await ask(model);
        if (!accept || accept(value)) return { ok: true, value };
        unreadable ??= value;
      } catch (cause) {
        const error = { code: typeof cause?.code === "string" ? cause.code : "provider_unavailable", status: typeof cause?.status === "number" ? cause.status : 502, ...(typeof cause?.costUsd === "number" ? { costUsd: cause.costUsd } : {}) };
        errors.push(error);
        onError?.(model, error);
        if (!FALLBACK_CODES.has(error.code)) return unreadable ? { ok: true, value: unreadable } : { ok: false, error };
        if (PASSING_CODES.has(error.code)) again.push(model);
      }
    }
    if (unreadable) break;
    candidates = again;
  }
  return unreadable ? { ok: true, value: unreadable } : { ok: false, error: mostHelpfulError(errors) };
}
