// Cena za osobę, za dobę i za osobę za dobę: jakie pytania do klienta dokładamy, gdy firma wybierze taką jednostkę.
// Bez dostępu do bazy, na kształcie szkicu z edytora cennika.

/** Jednostki, w których każda grupa gości może mieć inną cenę. */
export const PERSON_UNITS = ["osoba", "osobodoba"];
const ADULTS = { key: "dorosli", label: "Dorośli", type: "number", required: true, min: 0 };
const CHILDREN = { key: "dzieci", label: "Dzieci", type: "number", required: false, min: 0 };
const PEOPLE = { ...ADULTS, label: "Liczba osób", min: 1 };
const NIGHTS = { key: "doby", label: "Liczba dób", type: "number", required: true, min: 1 };
const AMOUNT = { key: "ilosc", label: "Ilość", type: "number", required: true, min: 1 };
const ranged = draft => draft.pricingMode === "range";

/** Pytania, które wynikają z samej ceny. Firma nie dopisuje ich ręcznie. */
export const pricedKeys = draft => new Set([draft.quantityParam, draft.timesParam, ...draft.rates.map(rate => rate.param)].filter(Boolean));

/** Zmiana jednostki razem z pytaniami do klienta. Pytania i dopłaty, które firma dodała sama, zostają. */
export function withUnit(draft, unit) {
  if (unit === draft.unit) return draft;
  const persons = PERSON_UNITS.includes(unit), wasPersons = PERSON_UNITS.includes(draft.unit);
  if (!persons && !wasPersons && unit !== "doba" && draft.unit !== "doba") return { ...draft, unit };
  const bound = pricedKeys(draft), nights = unit === "osobodoba" ? [NIGHTS] : [];
  // „Za osobę” i „za osobę za dobę” różnią się tylko liczbą dób, więc wpisane grupy i ceny zostają.
  const groups = !persons ? [unit === "doba" ? NIGHTS : AMOUNT] : wasPersons ? draft.parameters.filter(param => bound.has(param.key) && param.key !== draft.timesParam) : ranged(draft) ? [PEOPLE] : [ADULTS, CHILDREN];
  const own = draft.parameters.filter(param => !bound.has(param.key) && ![...groups, ...nights].some(item => item.key === param.key)), parameters = [...groups, ...nights, ...own];
  return {
    ...draft, unit, parameters, quantityParam: persons && wasPersons ? draft.quantityParam : groups[0].key, timesParam: nights[0]?.key ?? null,
    rates: !persons ? [] : wasPersons ? draft.rates : groups.slice(1).map(param => ({ param: param.key, amountGr: null })),
  };
}

/** Widełki mają jedną parę kwot dla wszystkich, więc zamiast dorosłych i dzieci pytamy o liczbę osób. */
export function withMode(draft, pricingMode) {
  if (pricingMode !== "range" || !PERSON_UNITS.includes(draft.unit)) return { ...draft, pricingMode };
  const groups = new Set(draft.rates.map(rate => rate.param)), parameters = draft.parameters.filter(param => !groups.has(param.key)).map(param => param.key === draft.quantityParam && groups.size ? { ...param, label: PEOPLE.label, min: PEOPLE.min } : param);
  return { ...draft, pricingMode, parameters, rates: [] };
}

/** Kolejna grupa z własną ceną, np. „Dzieci do 3 lat”. */
export function addRate(draft) {
  const used = new Set(draft.parameters.map(param => param.key));
  let number = 1;
  while (used.has(`grupa_${number}`)) number++;
  const key = used.has(CHILDREN.key) ? `grupa_${number}` : CHILDREN.key;
  return { ...draft, parameters: [...draft.parameters, { ...CHILDREN, key, label: key === CHILDREN.key ? CHILDREN.label : "" }], rates: [...draft.rates, { param: key, amountGr: null }] };
}
export const removeRate = (draft, key) => ({ ...draft, parameters: draft.parameters.filter(param => param.key !== key), rates: draft.rates.filter(rate => rate.param !== key) });
