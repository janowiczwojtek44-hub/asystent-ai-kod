// Jedno miejsce z modelami AI. Klient niczego nie wybiera: serwer dobiera model
// do rodzaju zadania. ID modeli sprawdzone w katalogu OpenRouter 2026-12-25, oba
// przetestowane po polsku. Darmowe modele bywają wycofywane bez zapowiedzi (tak
// zniknęło meta/muse-ember-1.1:free): wtedy dostawca odpowiada 404, a w panelu
// administratora pojawia się błąd „ai_model_gone”.

/** Darmowe AI przez OpenRouter (konto klienta, połączone przyciskiem „Połącz AI”). */
export const OPENROUTER_MODELS = Object.freeze({
  /** Pisanie tekstów: odpowiedzi, posty, oferty. Zawsze najpierw ten model. */
  writing: "google/gemma-4-31b-it:free",
  /**
   * Stały zapas do pisania (nie losowy), tylko gdy Gemma jest przeciążona lub
   * niedostępna. Inny dostawca (NVIDIA) niż Gemma (Google), bo darmowe Gemmy bywają
   * przeciążone wszystkie naraz. Sprawdzony 2026-12-25: dobra polszczyzna, a gdy
   * czegoś nie wie, pisze to wprost. Mniejsze Nemotrony zmyślały (np. zasady
   * pobytu z psem), więc się nie nadają. Czyta też zdjęcia, tak jak Gemma.
   */
  writingFallback: "nvidia/nemotron-3.5-super-vl:free",
  /** Segregowanie wiadomości i inne zadania pomocnicze: główny i zapasowy (nie losowy), u różnych dostawców. */
  helper: Object.freeze(["nvidia/nemotron-3.5-super-vl:free", "google/gemma-4-31b-it:free"]),
});

/** Modele, które obsługują ścisły schemat JSON (structured outputs). Pozostałe dostają tryb json_object. */
export const STRUCTURED_OUTPUT_MODELS = new Set(["nvidia/nemotron-3.5-super-vl:free"]);

/**
 * Modele, którym wyłączamy „myślenie”: segregowanie go nie potrzebuje, a z nim
 * Nemotron odpowiadał po ponad 45 s albo wcale (7 s bez niego).
 */
export const REASONING_OFF_MODELS = new Set(["nvidia/nemotron-3.5-super-vl:free"]);

/**
 * Własny płatny klucz (Zaawansowane). Model wybieramy przy zapisie klucza z listy
 * modeli dostępnych dla tego klucza: pierwszy pasujący wzorzec wygrywa.
 */
export const PAID_PROVIDERS = Object.freeze({
  openai: { label: "ChatGPT (OpenAI)", preferred: [/^gpt-6-luna$/, /^gpt-6-luna-\d/, /^gpt-6\.\d+-luna$/, /^gpt-5\.\d+-luna$/, /^gpt-5-mini$/, /^gpt-4\.1-mini$/, /^gpt-4o-mini$/] },
  gemini: { label: "Gemini (Google)", preferred: [/^gemini-3\.7-flash$/, /^gemini-3\.6-flash$/, /^gemini-3\.\d+-flash$/, /^gemini-3\.\d+-flash-lite$/, /^gemini-2\.5-flash$/] },
  anthropic: { label: "Claude (Anthropic)", preferred: [/^claude-haiku-5-5$/, /^claude-haiku-5-5-\d+$/, /^claude-haiku-5/, /^claude-haiku-4-5/, /^claude-3-5-haiku/] },
});
export const PAID_PROVIDER_IDS = Object.freeze(Object.keys(PAID_PROVIDERS));
/** Dostawcy, których już nie obsługujemy: zapisane klucze wymagają ponownego połączenia AI. */
export const RETIRED_PROVIDER_IDS = Object.freeze(["mistral", "deepseek", "xai"]);

/** Rodzaj zadania: pisanie (Gemma) albo pomocnicze (segregowanie). */
export function taskRole(task) {
  return task === "comment_analysis" || task === "inbox_triage" ? "helper" : "writing";
}

/** Wybiera model płatnego dostawcy z listy dostępnych dla klucza. */
export function pickPaidModel(provider, modelIds) {
  const config = PAID_PROVIDERS[provider];
  if (!config) return null;
  const ids = [...new Set((modelIds || []).map(String))];
  for (const pattern of config.preferred) {
    const match = ids.filter(id => pattern.test(id)).sort().reverse()[0];
    if (match) return match;
  }
  return null;
}

// Darmowe konto OpenRouter: ok. 50 zapytań dziennie, wspólnych dla wszystkich
// darmowych modeli (1000 po jednorazowym doładowaniu min. 10 USD). Licznik
// zeruje się o północy UTC.
export const FREE_DAILY_LIMIT = 50;
export const PAID_TIER_DAILY_LIMIT = 1000;
/** Tyle zapytań zostawiamy na pisanie: segregowanie i zadania w tle stają wcześniej. */
export const WRITING_RESERVE = 15;
/** Ile wiadomości segregujemy w jednym zapytaniu. */
export const TRIAGE_BATCH_SIZE = 10;

/** Początek bieżącej doby limitu (północ UTC). */
export function quotaDayStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

/** Kiedy limit się odnowi: kilka minut po północy UTC. */
export function nextQuotaReset(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5)).toISOString();
}

/** Czy zadanie zmieści się w dziennym limicie. Pomocnicze i w tle nie ruszają zapasu na pisanie. */
export function freeBudgetAllows({ used, limit = FREE_DAILY_LIMIT, role, background = false }) {
  const cap = role === "helper" || background ? Math.max(0, limit - WRITING_RESERVE) : limit;
  return used < cap;
}
