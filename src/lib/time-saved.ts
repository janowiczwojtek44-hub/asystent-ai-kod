/**
 * Conservative estimate of owner time saved by the assistant. Every item is
 * counted from a recorded event; the minutes per event are explicit, shown to
 * the client, and deliberately lower than doing the task by hand.
 */
export const TIME_SAVED_RULES = [
  { key: "classified", label: "Posegregowane wiadomości", minutes: 1, hint: "przeczytanie i przypisanie do kategorii" },
  { key: "reply_drafted", label: "Szkice odpowiedzi AI", minutes: 4, hint: "napisanie odpowiedzi od zera" },
  { key: "auto_sent", label: "Odpowiedzi wysłane automatycznie", minutes: 2, hint: "sprawdzenie i wysłanie odpowiedzi" },
  { key: "booked_online", label: "Rezerwacje przyjęte online", minutes: 4, hint: "rozmowa z klientem i wpisanie do kalendarza" },
  { key: "visit_messages", label: "Potwierdzenia i przypomnienia", minutes: 2, hint: "napisanie i wysłanie wiadomości do klienta" },
  { key: "content_generation", label: "Wygenerowane posty", minutes: 15, hint: "wymyślenie i napisanie posta" },
  { key: "social_post_revision", label: "Poprawione posty", minutes: 5, hint: "przeredagowanie tekstu" },
  { key: "scheduled_social_suggestion", label: "Automatyczne propozycje postów", minutes: 10, hint: "przygotowanie zestawu propozycji" },
] as const;

export type TimeSavedCounts = Partial<Record<typeof TIME_SAVED_RULES[number]["key"], number>>;

export function estimateTimeSaved(counts: TimeSavedCounts) {
  const items = TIME_SAVED_RULES.map(rule => {
    const count = Math.max(0, Math.floor(counts[rule.key] || 0));
    return { ...rule, count, total: count * rule.minutes };
  });
  return { items, minutes: items.reduce((sum, item) => sum + item.total, 0) };
}

export function formatDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return `${rest} min`;
  return rest ? `${hours} godz. ${rest} min` : `${hours} godz.`;
}

const minutesFor = (...keys: Array<typeof TIME_SAVED_RULES[number]["key"]>) => TIME_SAVED_RULES.filter(rule => keys.includes(rule.key)).reduce((sum, rule) => sum + rule.minutes, 0);
/** Minuty na jedną sprawę załatwioną w całości przez asystenta, złożone z tych samych reguł co licznik w aplikacji. */
export const TIME_BACK = [
  { key: "messages", label: "Wiadomość", minutes: minutesFor("classified", "reply_drafted"), hint: "przeczytanie, przypisanie do sprawy i odpowiedź", perMonth: 5 * 52 / 12 },
  { key: "visits", label: "Wizyta", minutes: minutesFor("booked_online") + 2 * minutesFor("visit_messages"), hint: "umówienie, potwierdzenie i przypomnienie", perMonth: 52 / 12 },
  { key: "posts", label: "Post", minutes: minutesFor("content_generation"), hint: "wymyślenie i napisanie tekstu", perMonth: 52 / 12 },
] as const;

/** Ile minut w miesiącu wraca do właściciela: wiadomości dziennie (pięć dni w tygodniu), wizyty i posty w tygodniu. */
export function monthlyTimeBack(counts: { messages: number; visits: number; posts: number }) {
  const part = Object.fromEntries(TIME_BACK.map(item => [item.key, Math.max(0, counts[item.key]) * item.minutes * item.perMonth])) as Record<typeof TIME_BACK[number]["key"], number>;
  return { ...part, total: part.messages + part.visits + part.posts };
}
