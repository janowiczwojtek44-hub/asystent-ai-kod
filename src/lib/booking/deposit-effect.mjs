import { pluralPl } from "../plural-pl.mjs";

const firms = count => `${count} ${pluralPl(count, ["firma", "firmy", "firm"])}`;

/** Wspólny wynik firm z jednej branży jednym zdaniem. Liczby są zbiorcze i zaokrąglone już w bazie. */
export function effectSentence({ percent_with: paid, percent_without: free, verdict }) {
  if (verdict === "lower") return `W Twojej branży z zaliczką jest mniej nieobecności: ${paid}%, a bez niej ${free}%.`;
  if (verdict === "higher") return `W Twojej branży z zaliczką jest więcej nieobecności: ${paid}%, a bez niej ${free}%.`;
  return `W Twojej branży nie widać wyraźnej różnicy: z zaliczką ${paid}% nieobecności, a bez niej ${free}%.`;
}

/** Skąd ten wynik i czego nie dowodzi. */
export const effectNote = ({ firms_with, firms_without }) => `Ostatnie 12 miesięcy, z zaliczką ${firms(firms_with)}, bez niej ${firms(firms_without)}. Te firmy mogą różnić się także czymś innym, więc to wskazówka, a nie gwarancja.`;

/** To samo dla administratora systemu: krótko, w wierszu branży. Puste verdict: jeszcze za mało firm, żeby cokolwiek policzyć. */
export function effectRow({ firms_with, percent_with, firms_without, percent_without, verdict }) {
  if (!verdict) return "za mało firm, żeby pokazać wynik";
  const label = { lower: "mniej nieobecności z zaliczką", higher: "więcej nieobecności z zaliczką" }[verdict] || "brak wyraźnej różnicy";
  return `${label}: ${percent_with}% z zaliczką (${firms(firms_with)}), ${percent_without}% bez niej (${firms(firms_without)})`;
}
export const agreedLabel = count => `${firms(count)} ${pluralPl(count, ["bierze", "biorą", "bierze"])} udział`;
