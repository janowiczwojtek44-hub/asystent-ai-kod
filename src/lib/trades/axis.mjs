// Oś doby na stronie głównej. Osobno od historii, żeby przeglądarka nie pobierała wszystkich tekstów.

/** Oś zaczyna się o 5:00, więc noc po północy leży za wieczorem, a nie przed rankiem. */
export const DAY_START = 300;
/** Miejsce godziny na osi: 0 = 5:00, 1 = 5:00 następnego dnia. */
export const axisPlace = minutes => ((minutes - DAY_START + 1440) % 1440) / 1440;
/** Odwrotnie: miejsce na osi → minuta doby. */
export const axisMinutes = place => Math.round(Math.min(1, Math.max(0, place)) * 1440 + DAY_START) % 1440;
