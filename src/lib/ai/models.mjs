// Jedno miejsce z modelami AI. Klient niczego nie wybiera i niczego nie podłącza: wszystkie
// firmy piszą na kluczu serwera (budget.mjs pilnuje ich budżetów). ID modeli sprawdzone w katalogu
// OpenRouter 2026-12-27. Gdy dostawca wycofa model, odpowiada 404, a w panelu administratora
// pojawia się błąd „ai_model_gone”. Darmowych modeli (:free) tu nie ma: ich operatorzy mogą
// zapisywać treść i się na niej uczyć, więc nadają się tylko do prób na zmyślonych wiadomościach.

/**
 * Plany i okresy próbne: tani płatny model na kluczu serwera. Zawsze bez zapisywania i bez
 * uczenia się na treści (patrz provider-adapters.mjs). Pierwszy pisze i segreguje, drugi
 * zastępuje go w awarii. Zanim zmienisz model, porównaj go: npm run ai:compare.
 */
export const PLATFORM_MODELS = Object.freeze(["google/gemma-4-31b-it", "nvidia/nemotron-3.5-super-vl"]);
/** Najwyższa cena w dolarach za milion tokenów. Droższego dostawcy tego samego modelu nie bierzemy. */
export const PLATFORM_MAX_PRICE = Object.freeze({ prompt: 0.4, completion: 1 });
/** Tyle dolarów liczymy, gdy nie wiadomo, ile kosztowało zapytanie (np. przerwane po czasie). Dwa razy więcej niż typowa odpowiedź. */
export const UNKNOWN_COST_USD = 0.003;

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

/** Ile wiadomości segregujemy w jednym zapytaniu. */
export const TRIAGE_BATCH_SIZE = 10;

/** Kiedy odnowi się dzienny limit (dostawcy albo wszystkich prób razem): kilka minut po północy UTC, czyli także po północy w Polsce. */
export function nextQuotaReset(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5)).toISOString();
}

