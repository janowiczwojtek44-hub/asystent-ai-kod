// Przy jakiej cenie klienci przestają się zgadzać: oferty z wynikiem podzielone na przedziały cen.

/** Od tylu ofert z wynikiem pokazujemy przedziały. Przy mniejszej liczbie o wyniku decyduje przypadek. */
export const ENOUGH = 30;
/** Najmniejszy przedział. */
const SMALLEST = 6;
/** Granicę ceny ogłaszamy, gdy przypadek dałby taką różnicę najwyżej raz na dwadzieścia usług. */
const SURE = 0.05;

/**
 * true: klient się zgodził, false: nie, null: nie wiadomo.
 * Kwota jest już w wiadomości, więc wygasła oferta wysłana ze skrzynki to „nie”, nawet gdy nikt jej nie otworzył.
 * Oferta z samego linku, której nikt nie otworzył, mogła w ogóle nie dotrzeć do klienta.
 */
export function quoteOutcome(quote, booked) {
  if (!quote.sent_at || quote.gross_gr == null) return null;
  if (quote.status === "zaakceptowana" || (quote.status === "wygasla" && booked?.has(quote.id))) return true;
  if (quote.status === "odrzucona") return false;
  if (quote.status === "wygasla") return quote.inbox_case_id || quote.opened_at ? false : null;
  return null;
}

/** Klient widział „od … do …”, więc przy widełkach liczy się środek. */
const priceOf = quote => quote.range_min_gross_gr == null ? quote.gross_gr : Math.round((quote.range_min_gross_gr + quote.gross_gr) / 2);

const factorials = [0];
const logFactorial = n => { for (let i = factorials.length; i <= n; i++) factorials[i] = factorials[i - 1] + Math.log(i); return factorials[n]; };
const logChoose = (n, k) => logFactorial(n) - logFactorial(k) - logFactorial(n - k);
/** Test Fishera: szansa, że przy cenie bez znaczenia drożej zgodziłoby się tak mało osób. */
function chance(below, above) {
  const agreed = below.agreed + above.agreed, all = logChoose(below.total + above.total, agreed);
  let sum = 0;
  for (let k = Math.max(0, agreed - below.total); k <= above.agreed; k++) sum += Math.exp(logChoose(above.total, k) + logChoose(below.total, agreed - k) - all);
  return sum;
}

/** Najokrąglejsza kwota większa od low i nie większa od high. rough: im więcej, tym mniej okrągła. */
export function roundBetween(low, high) {
  let rough = 0;
  for (let power = 10 ** Math.floor(Math.log10(high)); power >= 1; power /= 10) for (const step of [power, power / 2, power / 5]) {
    if (!Number.isInteger(step)) continue;
    const middle = Math.round((low + high) / 2 / step) * step;
    for (const value of [middle, middle - step, middle + step]) if (value > low && value <= high) return { value, rough };
    rough += 1;
  }
  return { value: high, rough };
}

const sum = offers => ({ agreed: offers.filter(offer => offer.agreed).length, total: offers.length });

/**
 * Oferty { price, agreed } → przedziały z podobną liczbą ofert i kwota, od której klienci wyraźnie częściej rezygnują.
 * Granica przedziału należy do wyższego: „poniżej 3500 zł” i „od 3500 zł”.
 */
export function splitByPrice(offers) {
  const sorted = [...offers].sort((left, right) => left.price - right.price), n = sorted.length;
  if (n < ENOUGH) return { bands: [], turn: null };
  const parts = n < 60 ? 3 : n < 100 ? 4 : 5, cuts = [];
  for (let part = 1; part < parts; part++) {
    let best = null;
    for (let at = (cuts.at(-1)?.at || 0) + SMALLEST; at <= n - SMALLEST * (parts - part); at++) {
      if (sorted[at - 1].price === sorted[at].price) continue;
      const { value, rough } = roundBetween(sorted[at - 1].price, sorted[at].price), score = Math.abs(at - (n * part) / parts) / n + rough * 0.012;
      if (!best || score < best.score) best = { at, value, score };
    }
    if (best) cuts.push(best);
  }
  const edges = [0, ...cuts.map(cut => cut.at), n];
  const bands = edges.slice(1).map((end, index) => {
    const inside = sorted.slice(edges[index], end);
    return { from: cuts[index - 1]?.value ?? null, to: cuts[index]?.value ?? null, low: inside[0].price, high: inside.at(-1).price, ...sum(inside) };
  });
  let turn = null;
  for (const { at, value } of cuts) {
    const below = sum(sorted.slice(0, at)), above = sum(sorted.slice(at)), luck = chance(below, above) * cuts.length;
    if (luck <= SURE && (!turn || luck < turn.luck)) turn = { from: value, below, above, luck };
  }
  return { bands, turn: turn && { from: turn.from, below: turn.below, above: turn.above } };
}

/**
 * Oferty firmy → dla każdej usługi z cennika: ile ofert ma wynik i jak klienci odpowiadali przy różnych kwotach.
 * Usługa liczona od ilości ma drugi widok, „za m²”, o ile stawka za jednostkę w ogóle się zmieniała.
 */
export function acceptanceByService(quotes, services, booked = new Set()) {
  return Object.fromEntries((services || []).map(service => {
    const offers = [];
    for (const quote of quotes || []) {
      const agreed = quote.service_id === service.id ? quoteOutcome(quote, booked) : null;
      if (agreed === null) continue;
      const quantity = service.quantity_param ? Number(quote.params?.[service.quantity_param]) : 0;
      offers.push({ price: priceOf(quote), agreed, unit: quantity > 0 ? Math.round(priceOf(quote) / quantity) : null });
    }
    const total = splitByPrice(offers), unit = splitByPrice(offers.filter(offer => offer.unit !== null).map(offer => ({ price: offer.unit, agreed: offer.agreed })));
    const { agreed, total: known } = sum(offers);
    return [service.id, { known, agreed, total, unit: unit.bands.length > 1 ? unit : null }];
  }));
}
