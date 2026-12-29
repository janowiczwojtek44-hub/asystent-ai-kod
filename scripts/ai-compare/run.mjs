// npm run ai:compare
// Puszcza 30 zmyślonych wiadomości przez trzy tanie modele i pokazuje, który najmniej zmyśla. Inne modele: npm run ai:compare -- model1 model2
// Klucz OpenRouter wklejasz po uruchomieniu (albo jest w OPENROUTER_API_KEY). Nigdzie go nie zapisujemy.
import { mkdir, writeFile } from "node:fs/promises";
import { PLATFORM_MAX_PRICE, PLATFORM_MODELS } from "../../src/lib/ai/models.mjs";
import { createProviderAdapter } from "../../src/lib/ai/provider-adapters.mjs";
import { CASES } from "./cases.mjs";
import { rank, requestFor, score } from "./score.mjs";

const REPORT = "out/porownanie-modeli.md", AT_ONCE = 5;
const ERRORS = {
  provider_credentials_rejected: "OpenRouter nie przyjął klucza albo skończył się limit ustawiony na tym kluczu.", provider_no_credits: "Na koncie OpenRouter nie ma środków.",
  provider_model_unavailable: "żaden operator nie spełnia warunków (prywatność, cena)", provider_rate_limited: "za dużo zapytań naraz", provider_model_busy: "model przeciążony", provider_timeout: "za długo", provider_empty_response: "pusta odpowiedź",
};
/** Z takim błędem reszta zapytań też się nie uda. */
const STOP = new Set(["provider_credentials_rejected", "provider_no_credits"]);

/** Pyta o klucz i nie pokazuje go na ekranie. */
function askForKey() {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) return Promise.resolve("");
  stdout.write("Wklej klucz OpenRouter (nie będzie widoczny) i naciśnij Enter: ");
  return new Promise(resolve => {
    let key = "";
    stdin.setRawMode(true); stdin.setEncoding("utf8"); stdin.resume();
    stdin.on("data", function read(chunk) {
      for (const char of chunk) {
        if (char === "\u0003") { stdin.setRawMode(false); stdout.write("\n"); process.exit(130); }
        if (char === "\r" || char === "\n") { stdin.off("data", read); stdin.setRawMode(false); stdin.pause(); stdout.write("\n"); return resolve(key.trim()); }
        key = char === "\u007f" || char === "\b" ? key.slice(0, -1) : key + char;
      }
    });
  });
}

export async function compare({ models, apiKey, cases = CASES, fetchImpl = fetch, onProgress = () => {} }) {
  const adapter = createProviderAdapter("openrouter", fetchImpl); let stopped = null;
  return Promise.all(models.map(async model => {
    const queue = [...cases], rows = [];
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let item = queue.shift(); item && !stopped; item = queue.shift()) {
        const request = requestFor(item), started = Date.now();
        try {
          const answer = await adapter.complete({ apiKey, model, ...request });
          rows.push({ id: item.id, text: item.text, ms: Date.now() - started, costUsd: answer.usage?.provider_cost_usd, ...score(item, answer.output[0].content[0].text, request.input) });
        } catch (error) {
          if (STOP.has(error.code)) stopped = error;
          rows.push({ id: item.id, text: item.text, ms: Date.now() - started, error: error.code || "unknown" });
        }
        onProgress();
      }
    }));
    if (stopped) throw stopped;
    return { model, rows: cases.map(item => rows.find(row => row.id === item.id)) };
  }));
}

const cents = usd => `${(usd * 100).toFixed(3).replace(".", ",")} centa`;
export function report(ranking) {
  const lines = ["# Porównanie modeli", "", `Wiadomości: ${ranking[0].rows.length}, wszystkie zmyślone. Automat łapie liczby, adresy i twierdzenia spoza faktów, ale nie wszystko: przeczytaj odpowiedzi poniżej.`, "",
    "| Model | Zmyśla | Pomija fakty | Nieczytelne | Błędy | Koszt odpowiedzi | Czas |", "| --- | --- | --- | --- | --- | --- | --- |",
    ...ranking.map(row => `| ${row.model} | ${row.invented} | ${row.missed} | ${row.broken} | ${row.failed} | ${cents(row.costUsd)} | ${row.seconds.toFixed(1).replace(".", ",")} s |`)];
  for (const [index, { id, text }] of ranking[0].rows.entries()) {
    lines.push("", `## ${id}`, "", `> ${text}`);
    for (const { model, rows } of ranking) {
      const row = rows[index], marks = row.error ? [ERRORS[row.error] || row.error] : [...(row.broken ? ["nieczytelna"] : []), ...row.invented.map(found => `ZMYŚLONE: ${found}`), ...row.missed];
      lines.push("", `**${model}**${marks.length ? ` (${marks.join("; ")})` : ""}`, "", row.error ? "Brak odpowiedzi." : row.reply);
    }
  }
  return lines.join("\n") + "\n";
}

if (import.meta.main) {
  const models = process.argv.slice(2).length ? process.argv.slice(2) : [...PLATFORM_MODELS, "qwen/qwen4-35b-a3b"];
  const most = CASES.map(requestFor).reduce((sum, { instructions, input, maxOutputTokens }) => sum + ((instructions.length + input.length) / 2.5 * PLATFORM_MAX_PRICE.prompt + maxOutputTokens * PLATFORM_MAX_PRICE.completion) / 1e6, 0) * models.length;
  console.log(`Modele: ${models.join(", ")}\nCały test kosztuje najwyżej ${most.toFixed(2).replace(".", ",")} USD z Twojego konta OpenRouter.`);
  const apiKey = process.env.OPENROUTER_API_KEY?.trim() || await askForKey();
  if (!apiKey) { console.error("Brak klucza OpenRouter."); process.exit(1); }
  let done = 0;
  try {
    const ranking = rank(await compare({ models, apiKey, onProgress: () => process.stdout.write(`\r${++done} z ${models.length * CASES.length}`) }));
    await mkdir("out", { recursive: true }); await writeFile(REPORT, report(ranking));
    console.log("\n"); console.table(ranking.map(row => ({ Model: row.model, "Zmyśla": row.invented, "Pomija fakty": row.missed, "Nieczytelne": row.broken, "Błędy": row.failed, "Koszt odpowiedzi": cents(row.costUsd), "Czas (s)": +row.seconds.toFixed(1) })));
    console.log(ranking[0].answered ? `Najmniej zmyśla: ${ranking[0].model}. Wszystkie odpowiedzi są w pliku ${REPORT}. Model ustawia się w src/lib/ai/models.mjs (PLATFORM_MODELS).` : `Żaden model nie odpowiedział. Szczegóły w pliku ${REPORT}.`);
  } catch (error) { console.error(`\n${ERRORS[error.code] || "Test się nie udał. Spróbuj ponownie."}`); process.exit(1); }
}
